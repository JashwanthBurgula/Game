import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  FIXED_DT,
  KART_CONFIGS,
  KartWorld,
  MAX_ROOM_PLAYERS,
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  RaceLapTimer,
  SNAPSHOT_RATE_HZ,
  TRACKS_BY_ID,
  getTrackById,
  initPhysics,
  packKartState,
  rankRacers,
  sanitizeKartInput,
  type AiKartDriver,
  type AiKartPerception,
  type ClientToServerMsg,
  type KartClassId,
  type KartInput,
  type LobbyPlayerInfo,
  type RaceResultRow,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type ServerToClientMsg,
  type TrackId,
} from '@apex/shared';

const PORT = Number(process.env.PORT ?? 3001);
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECONNECT_GRACE_MS = 30_000;
const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
};

interface PlayerConn {
  id: string;
  sessionToken: string;
  name: string;
  kartId: KartClassId;
  ready: boolean;
  connected: boolean;
  disconnectedAtMs: number | null;
  slotIndex: number;
  ws: WebSocket | null;
  latestInput: KartInput;
  lastSeq: number;
  inputQueue: Map<number, KartInput>;
  netemOneWayMs: number;
  netemLossProb: number;
  timer: RaceLapTimer | null;
  finished: boolean;
  finishTimeMs: number | null;
}

interface BotRacer {
  id: string;
  name: string;
  kartId: KartClassId;
  driver: AiKartDriver;
  timer: RaceLapTimer;
  finished: boolean;
  finishTimeMs: number | null;
}

interface Room {
  id: string;
  hostId: string;
  phase: 'lobby' | 'countdown' | 'racing' | 'results';
  countdownRemS: number;
  raceElapsedMs: number;
  settings: RoomSettings;
  world: KartWorld;
  players: Map<string, PlayerConn>;
  bots: BotRacer[];
  results: RaceResultRow[];
  serverTick: number;
  lastSnapshotMs: number;
  slotCounter: number;
}

const trackTrimeshes = new Map<TrackId, { vertices: Float32Array; indices: Uint32Array }>();
const rooms = new Map<string, Room>();
let nextPlayerNum = 1;

function generateRoomId(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)]!;
  }
  return code;
}

function buildWorldForSettings(settings: RoomSettings): KartWorld {
  const trackId = settings.trackId;
  if (trackId === 'proving-ground') {
    const w = new KartWorld();
    w.setWeather(settings.weather);
    w.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
    return w;
  }

  const compiled = getTrackById(trackId);
  const w = new KartWorld(
    (x, y, z) => compiled.projectPoint(x, z, y).surface,
    (x, y, z) => compiled.sampleGround(x, y, z)
  );
  w.setWeather(settings.weather);
  const tm = trackTrimeshes.get(compiled.def.id as TrackId) ?? compiled.buildBarrierTrimesh();
  w.addStaticTrimesh(tm.vertices, tm.indices, 'asphalt', 0.22, 0.08);
  return w;
}

function getSpawnPose(trackId: RoomTrackId, kartId: KartClassId, slot: number) {
  const cfg = KART_CONFIGS[kartId];
  if (trackId !== 'proving-ground') {
    const track = getTrackById(trackId);
    const grid = track.getGridPose(slot);
    return {
      pos: { x: grid.pos.x, y: grid.pos.y + cfg.cogHeightM + 0.02, z: grid.pos.z },
      yawRad: grid.yawRad,
    };
  }
  const spawnX = (slot % 2 === 0 ? -2.2 : 2.2) + Math.floor(slot / 2) * 0.5;
  const spawnZ = 10 + Math.floor(slot / 2) * 3.2;
  return { pos: { x: spawnX, y: cfg.cogHeightM, z: spawnZ }, yawRad: 0 };
}

function createRoom(requestedId: string | undefined, requestedTrack?: RoomTrackId, startInLobby = false): Room {
  const id = (requestedId && requestedId.trim().toUpperCase()) || generateRoomId();
  const trackId: RoomTrackId =
    requestedTrack ?? (id.startsWith('FLAT') ? 'proving-ground' : 'sunrise-circuit');
  const settings: RoomSettings = {
    trackId,
    laps: trackId === 'proving-ground' ? 3 : getTrackById(trackId).def.defaultLaps,
    weather: 'dry',
    timeOfDay: 'sunrise',
    botsFillEmpty: false,
  };
  const room: Room = {
    id,
    hostId: '',
    phase: startInLobby ? 'lobby' : 'racing',
    countdownRemS: 0,
    raceElapsedMs: 0,
    settings,
    world: buildWorldForSettings(settings),
    players: new Map(),
    bots: [],
    results: [],
    serverTick: 0,
    lastSnapshotMs: 0,
    slotCounter: 0,
  };
  rooms.set(id, room);
  return room;
}

function makeRoomStateMsg(room: Room): ServerRoomStateMsg {
  const players: LobbyPlayerInfo[] = [];
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      kartId: p.kartId,
      ready: p.ready,
      isHost: p.id === room.hostId,
      connected: p.connected,
      slotIndex: p.slotIndex,
    });
  }
  return {
    type: 'room_state',
    roomId: room.id,
    phase: room.phase,
    countdownSec: Math.ceil(room.countdownRemS),
    hostId: room.hostId,
    settings: { ...room.settings },
    players,
    results: room.results,
  };
}

function broadcastRoomState(room: Room): void {
  const msg = makeRoomStateMsg(room);
  for (const p of room.players.values()) {
    if (p.ws && p.ws.readyState === p.ws.OPEN) {
      sendImmediate(p.ws, msg);
    }
  }
}

function startRoomRace(room: Room): void {
  room.world = buildWorldForSettings(room.settings);
  room.bots = [];
  room.results = [];
  room.raceElapsedMs = 0;
  room.phase = room.settings.trackId === 'proving-ground' ? 'racing' : 'countdown';
  room.countdownRemS = room.phase === 'countdown' ? 3.0 : 0;

  const track = room.settings.trackId === 'proving-ground' ? null : getTrackById(room.settings.trackId);
  let slot = 0;
  for (const p of room.players.values()) {
    p.slotIndex = slot++;
    const spawn = getSpawnPose(room.settings.trackId, p.kartId, p.slotIndex);
    room.world.addKart({
      id: p.id,
      kartId: p.kartId,
      pos: spawn.pos,
      yawRad: spawn.yawRad,
    });
    p.finished = false;
    p.finishTimeMs = null;
    p.latestInput = { ...ZERO_INPUT };
    p.timer = track ? new RaceLapTimer(track) : null;
    if (p.timer) {
      p.timer.update(spawn.pos.x, spawn.pos.z, 0, undefined, spawn.pos.y);
    }
  }
  // Multiplayer rooms race strictly with the human players who joined (no AI bots)
  room.slotCounter = slot;

  // Push fresh welcome positions so connected clients reset their local PredictionEngine on new grid
  for (const p of room.players.values()) {
    const spawn = getSpawnPose(room.settings.trackId, p.kartId, p.slotIndex);
    if (p.ws && p.ws.readyState === p.ws.OPEN) {
      sendImmediate(p.ws, {
        type: 'welcome',
        protocolVersion: PROTOCOL_VERSION,
        physicsVersion: PHYSICS_VERSION,
        playerId: p.id,
        sessionToken: p.sessionToken,
        roomId: room.id,
        trackId: room.settings.trackId,
        serverTick: room.serverTick,
        kartId: p.kartId,
        spawnPos: spawn.pos,
        spawnYawRad: spawn.yawRad,
        isHost: p.id === room.hostId,
        phase: room.phase,
        settings: { ...room.settings },
      });
    }
  }
  broadcastRoomState(room);
}

function sendWithOptionalNetem(player: PlayerConn, msg: ServerToClientMsg): void {
  const ws = player.ws;
  if (!ws) return;
  const raw = JSON.stringify(msg);
  if (player.netemLossProb > 0 && Math.random() < player.netemLossProb) {
    return;
  }
  if (player.netemOneWayMs > 0) {
    const jitter = (Math.random() * 2 - 1) * 6;
    setTimeout(() => {
      if (ws.readyState === ws.OPEN) {
        ws.send(raw);
      }
    }, Math.max(0, player.netemOneWayMs + jitter));
  } else if (ws.readyState === ws.OPEN) {
    ws.send(raw);
  }
}

function sendImmediate(ws: WebSocket, msg: ServerToClientMsg): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

let initPromise: Promise<void> | null = null;
let loopStarted = false;

async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await initPhysics();
      for (const track of Object.values(TRACKS_BY_ID)) {
        trackTrimeshes.set(track.def.id as TrackId, track.buildBarrierTrimesh());
      }
      startSimulationLoop();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

export const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const pathname = (req.url ?? '/').split('?')[0];
  if (pathname === '/health' || pathname === '/api/health') {
    void ensureInitialized()
      .then(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            protocolVersion: PROTOCOL_VERSION,
            physicsVersion: PHYSICS_VERSION,
            rooms: rooms.size,
          })
        );
      })
      .catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', error: String(err) }));
      });
    return;
  }
  if (pathname === '/ws' || pathname === '/api/ws') {
    void ensureInitialized();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'apex-kart-ws', rooms: rooms.size }));
    return;
  }
  res.writeHead(404);
  res.end('Not Found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let boundRoom: Room | null = null;
  let boundPlayer: PlayerConn | null = null;
  let readyForMessages = false;
  const earlyMessages: string[] = [];

  const handleRawMessage = (rawText: string): void => {
    let msg: ClientToServerMsg;
    try {
      msg = JSON.parse(rawText) as ClientToServerMsg;
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        const pong: ServerToClientMsg = {
          type: 'pong',
          clientTimeMs: msg.clientTimeMs,
          serverTimeMs: Date.now(),
        };
        if (boundPlayer && boundPlayer.netemOneWayMs > 0) {
          const playerRef = boundPlayer;
          const jitter = (Math.random() * 2 - 1) * 6;
          setTimeout(() => {
            if (playerRef.ws && playerRef.ws.readyState === playerRef.ws.OPEN) {
              playerRef.ws.send(JSON.stringify(pong));
            }
          }, Math.max(0, playerRef.netemOneWayMs * 2 + jitter));
        } else {
          sendImmediate(ws, pong);
        }
        return;
      }

      if (msg.type === 'join') {
        if (msg.protocolVersion !== PROTOCOL_VERSION || msg.physicsVersion !== PHYSICS_VERSION) {
          sendImmediate(ws, {
            type: 'error',
            code: 'VERSION_MISMATCH',
            message: `Expected protocol ${PROTOCOL_VERSION} / physics ${PHYSICS_VERSION}`,
          });
          ws.close();
          return;
        }

        const requestedCode = msg.roomId?.trim().toUpperCase();
        let room = requestedCode ? rooms.get(requestedCode) : undefined;
        if (!room) {
          if (msg.intent === 'join') {
            sendImmediate(ws, {
              type: 'error',
              code: 'ROOM_NOT_FOUND',
              message: `Room "${requestedCode || ''}" not found. Check the code or ask the host to create it.`,
            });
            ws.close();
            return;
          }
          room = createRoom(requestedCode, msg.trackId, Boolean(msg.lobbyMode));
          if (msg.initialSettings) {
            if (msg.initialSettings.trackId) room.settings.trackId = msg.initialSettings.trackId;
            if (typeof msg.initialSettings.laps === 'number') {
              room.settings.laps = Math.max(1, Math.min(12, Math.round(msg.initialSettings.laps)));
            }
            if (msg.initialSettings.weather) room.settings.weather = msg.initialSettings.weather;
          }
        }

        // Check 30 s sessionToken reconnect first
        let reconnecting: PlayerConn | undefined;
        if (msg.sessionToken) {
          for (const existing of room.players.values()) {
            if (existing.sessionToken === msg.sessionToken) {
              reconnecting = existing;
              break;
            }
          }
        }

        const netemRttMs = Math.max(0, Number(msg.netemRttMs ?? process.env.NETEM_RTT_MS ?? 0));
        const netemLossPct = Math.max(0, Math.min(20, Number(msg.netemLossPct ?? process.env.NETEM_LOSS_PCT ?? 0)));

        if (reconnecting) {
          reconnecting.ws = ws;
          reconnecting.connected = true;
          reconnecting.disconnectedAtMs = null;
          reconnecting.netemOneWayMs = netemRttMs * 0.5;
          reconnecting.netemLossProb = netemLossPct / 100;
          boundRoom = room;
          boundPlayer = reconnecting;
          const pose = room.world.getKartPose(reconnecting.id);
          const fallback = getSpawnPose(room.settings.trackId, reconnecting.kartId, reconnecting.slotIndex);
          sendImmediate(ws, {
            type: 'welcome',
            protocolVersion: PROTOCOL_VERSION,
            physicsVersion: PHYSICS_VERSION,
            playerId: reconnecting.id,
            sessionToken: reconnecting.sessionToken,
            roomId: room.id,
            trackId: room.settings.trackId,
            serverTick: room.serverTick,
            kartId: reconnecting.kartId,
            spawnPos: pose?.pos ?? fallback.pos,
            spawnYawRad: fallback.yawRad,
            isHost: reconnecting.id === room.hostId,
            phase: room.phase,
            settings: { ...room.settings },
          });
          broadcastRoomState(room);
          return;
        }

        if (room.players.size >= MAX_ROOM_PLAYERS) {
          sendImmediate(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: `Room is full (max ${MAX_ROOM_PLAYERS} players)`,
          });
          ws.close();
          return;
        }

        const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'rookie-rental';
        const playerId = `p${nextPlayerNum++}`;
        const sessionToken = crypto.randomUUID();
        const slot = room.slotCounter++;
        const spawn = getSpawnPose(room.settings.trackId, kartId, slot);

        room.world.addKart({
          id: playerId,
          kartId,
          pos: spawn.pos,
          yawRad: spawn.yawRad,
        });

        const track =
          room.settings.trackId === 'proving-ground'
            ? null
            : getTrackById(room.settings.trackId);

        const isJoiningHost = !room.hostId || !room.players.has(room.hostId);
        const player: PlayerConn = {
          id: playerId,
          sessionToken,
          name: (msg.name || playerId).trim().slice(0, 20),
          kartId,
          ready: !msg.lobbyMode || isJoiningHost,
          connected: true,
          disconnectedAtMs: null,
          slotIndex: slot,
          ws,
          latestInput: { ...ZERO_INPUT },
          lastSeq: 0,
          inputQueue: new Map(),
          netemOneWayMs: netemRttMs * 0.5,
          netemLossProb: netemLossPct / 100,
          timer: track ? new RaceLapTimer(track) : null,
          finished: false,
          finishTimeMs: null,
        };

        if (!room.hostId || !room.players.has(room.hostId)) {
          room.hostId = playerId;
        }
        room.players.set(playerId, player);
        boundRoom = room;
        boundPlayer = player;

        sendImmediate(ws, {
          type: 'welcome',
          protocolVersion: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          playerId,
          sessionToken,
          roomId: room.id,
          trackId: room.settings.trackId,
          serverTick: room.serverTick,
          kartId,
          spawnPos: spawn.pos,
          spawnYawRad: spawn.yawRad,
          isHost: room.hostId === playerId,
          phase: room.phase,
          settings: { ...room.settings },
        });
        broadcastRoomState(room);
        return;
      }

      if (!boundRoom || !boundPlayer) return;

      if (msg.type === 'lobby_update') {
        if (typeof msg.ready === 'boolean') boundPlayer.ready = msg.ready;
        if (typeof msg.name === 'string' && msg.name.trim()) {
          boundPlayer.name = msg.name.trim().slice(0, 20);
        }
        if (msg.kartId && KART_CONFIGS[msg.kartId]) {
          boundPlayer.kartId = msg.kartId;
        }
        if (msg.settings && boundRoom.hostId === boundPlayer.id && boundRoom.phase === 'lobby') {
          const s = msg.settings;
          if (s.trackId) boundRoom.settings.trackId = s.trackId;
          if (typeof s.laps === 'number') {
            boundRoom.settings.laps = Math.max(1, Math.min(12, Math.round(s.laps)));
          }
          if (s.weather) boundRoom.settings.weather = s.weather;
          if (s.timeOfDay) boundRoom.settings.timeOfDay = s.timeOfDay;
          // Multiplayer rooms always race strictly with connected human players (no AI bots)
          boundRoom.settings.botsFillEmpty = false;
        }
        broadcastRoomState(boundRoom);
        return;
      }

      if (msg.type === 'start_race' && boundRoom.hostId === boundPlayer.id) {
        const players = Array.from(boundRoom.players.values());
        if (players.length >= 2 && !players.every((p) => p.ready)) {
          sendImmediate(ws, {
            type: 'error',
            code: 'PLAYERS_NOT_READY',
            message: 'Wait until all joined players click Ready.',
          });
          return;
        }
        startRoomRace(boundRoom);
        return;
      }

      if (msg.type === 'rematch' && boundRoom.hostId === boundPlayer.id) {
        boundRoom.phase = 'lobby';
        boundRoom.results = [];
        for (const p of boundRoom.players.values()) {
          p.ready = p.id === boundRoom.hostId;
        }
        broadcastRoomState(boundRoom);
        return;
      }

      if (msg.type === 'input') {
        const applyInput = () => {
          if (!boundPlayer) return;
          if (Array.isArray(msg.redundant)) {
            for (const r of msg.redundant) {
              if (typeof r.seq === 'number' && r.seq > boundPlayer.lastSeq && !boundPlayer.inputQueue.has(r.seq)) {
                boundPlayer.inputQueue.set(r.seq, sanitizeKartInput(r));
              }
            }
          }
          if (typeof msg.seq === 'number' && msg.seq > boundPlayer.lastSeq) {
            boundPlayer.inputQueue.set(msg.seq, sanitizeKartInput(msg));
          }
          if (boundPlayer.inputQueue.size > 48) {
            const keys = Array.from(boundPlayer.inputQueue.keys()).sort((a, b) => a - b);
            while (boundPlayer.inputQueue.size > 32 && keys.length > 0) {
              boundPlayer.inputQueue.delete(keys.shift()!);
            }
          }
        };

        if (boundPlayer.netemLossProb > 0 && Math.random() < boundPlayer.netemLossProb) {
          return;
        }
        if (boundPlayer.netemOneWayMs > 0) {
          const jitter = (Math.random() * 2 - 1) * 6;
          setTimeout(applyInput, Math.max(0, boundPlayer.netemOneWayMs + jitter));
        } else {
          applyInput();
        }
      }
    };

    ws.on('message', (data) => {
      const rawText = data.toString();
      if (!readyForMessages) {
        earlyMessages.push(rawText);
        return;
      }
      handleRawMessage(rawText);
    });

    void ensureInitialized()
      .then(() => {
        if (ws.readyState !== ws.OPEN) {
          earlyMessages.length = 0;
          return;
        }
        readyForMessages = true;
        for (const buffered of earlyMessages) {
          handleRawMessage(buffered);
        }
        earlyMessages.length = 0;
      })
      .catch((err) => {
        console.error('[apex-server] init failed during ws connect:', err);
        ws.close(1011, 'Server initialization failed');
      });

    ws.on('close', () => {
      if (boundRoom && boundPlayer) {
        boundPlayer.ws = null;
        boundPlayer.connected = false;
        boundPlayer.disconnectedAtMs = Date.now();

        // Host migration if host left
        if (boundRoom.hostId === boundPlayer.id) {
          const nextHost = Array.from(boundRoom.players.values()).find((p) => p.connected && p.id !== boundPlayer!.id);
          if (nextHost) {
            boundRoom.hostId = nextHost.id;
          }
        }
        broadcastRoomState(boundRoom);
      }
    });
  });

function startSimulationLoop(): void {
  if (loopStarted) return;
  loopStarted = true;

  const TICK_MS = 1000 / 60;
  const SNAP_INTERVAL_MS = 1000 / SNAPSHOT_RATE_HZ;
  let lastLoopTime = performance.now();
  let accumulatorMs = 0;

  setInterval(() => {
    const now = performance.now();
    accumulatorMs = Math.min(accumulatorMs + (now - lastLoopTime), 100);
    lastLoopTime = now;

    while (accumulatorMs >= TICK_MS) {
      accumulatorMs -= TICK_MS;
      const wallMs = Date.now();

      for (const [roomId, room] of rooms) {
        // Expire disconnected players past 30 s grace window
        let expiredAny = false;
        for (const [pid, p] of room.players) {
          if (!p.connected && p.disconnectedAtMs !== null && wallMs - p.disconnectedAtMs > RECONNECT_GRACE_MS) {
            room.players.delete(pid);
            room.world.removeKart(pid);
            expiredAny = true;
          }
        }
        if (room.players.size === 0) {
          rooms.delete(roomId);
          continue;
        }
        if (expiredAny) {
          if (!room.players.has(room.hostId)) {
            const first = room.players.values().next().value;
            if (first) room.hostId = first.id;
          }
          broadcastRoomState(room);
        }

        if (room.phase === 'lobby' || room.phase === 'results') {
          continue;
        }

        const tickDt = 1 / 60;
        if (room.phase === 'countdown') {
          room.countdownRemS = Math.max(0, room.countdownRemS - tickDt);
          if (room.countdownRemS <= 0) {
            room.phase = 'racing';
            broadcastRoomState(room);
          }
        } else {
          room.raceElapsedMs += tickDt * 1000;
        }

        const inputs: Record<string, KartInput> = {};
        const ackSeqs: Record<string, number> = {};
        for (const p of room.players.values()) {
          const nextSeq = p.lastSeq + 1;
          const queued = p.inputQueue.get(nextSeq);
          if (queued) {
            p.inputQueue.delete(nextSeq);
            p.latestInput = queued;
            p.lastSeq = nextSeq;
          } else if (p.inputQueue.size >= 3) {
            const keys = Array.from(p.inputQueue.keys()).sort((a, b) => a - b);
            const firstKey = keys[0];
            if (firstKey !== undefined) {
              p.latestInput = p.inputQueue.get(firstKey)!;
              p.inputQueue.delete(firstKey);
              p.lastSeq = firstKey;
            }
          }
          inputs[p.id] =
            room.phase === 'countdown'
              ? { throttle: 0, brake: 0.5, steer: 0, shiftUp: false, shiftDown: false }
              : p.latestInput;
          ackSeqs[p.id] = p.lastSeq;
        }

        // Bot perceptions & AI driving inputs
        const track =
          room.settings.trackId === 'proving-ground'
            ? null
            : getTrackById(room.settings.trackId);
        if (track && room.bots.length > 0) {
          if (room.phase === 'countdown') {
            for (const b of room.bots) {
              inputs[b.id] = { throttle: 0.35, brake: 0.65, steer: 0, shiftUp: false, shiftDown: false };
            }
          } else {
            const perceptions: AiKartPerception[] = [];
            for (const p of room.players.values()) {
              const pose = room.world.getKartPose(p.id);
              const tel = room.world.getKartTelemetry(p.id);
              if (pose && tel) perceptions.push({ id: p.id, pos: pose.pos, rot: pose.rot, telemetry: tel, kartId: p.kartId });
            }
            for (const b of room.bots) {
              const pose = room.world.getKartPose(b.id);
              const tel = room.world.getKartTelemetry(b.id);
              if (pose && tel) perceptions.push({ id: b.id, pos: pose.pos, rot: pose.rot, telemetry: tel, kartId: b.kartId });
            }
            for (const b of room.bots) {
              const selfP = perceptions.find((x) => x.id === b.id);
              if (selfP) {
                inputs[b.id] = b.driver.computeInput(selfP, perceptions, track);
              }
            }
          }
        }

        // Two 120 Hz substeps per 60 Hz tick
        room.world.step(inputs, FIXED_DT);
        room.world.step(inputs, FIXED_DT);
        room.serverTick += 1;

        // Track lap completion & race results when racing on circuit
        if (room.phase === 'racing' && track) {
          for (const p of room.players.values()) {
            const pose = room.world.getKartPose(p.id);
            if (pose && p.timer && !p.finished) {
              p.timer.update(pose.pos.x, pose.pos.z, tickDt, undefined, pose.pos.y);
              if (p.timer.state.lapNumber > room.settings.laps) {
                p.finished = true;
                p.finishTimeMs = room.raceElapsedMs;
              }
            }
          }
          for (const b of room.bots) {
            const pose = room.world.getKartPose(b.id);
            if (pose && !b.finished) {
              b.timer.update(pose.pos.x, pose.pos.z, tickDt, undefined, pose.pos.y);
              if (b.timer.state.lapNumber > room.settings.laps) {
                b.finished = true;
                b.finishTimeMs = room.raceElapsedMs;
              }
            }
          }

          const allHumansFinished =
            room.players.size > 0 && Array.from(room.players.values()).every((p) => p.finished);
          if (allHumansFinished) {
            const entries = [
              ...Array.from(room.players.values()).map((p) => ({
                id: p.id,
                name: p.name,
                isPlayer: true,
                kartId: p.kartId,
                lapNumber: p.timer?.state.lapNumber ?? 1,
                progressFrac: p.timer?.state.progressFrac ?? 0,
                hasStartedLap: p.timer?.state.hasStartedLap ?? true,
                raceStarted: true,
                finished: p.finished,
                finishTimeMs: p.finishTimeMs,
                bestLapMs: p.timer?.state.bestLapMs ?? null,
              })),
              ...room.bots.map((b) => ({
                id: b.id,
                name: b.name,
                isPlayer: false,
                kartId: b.kartId,
                lapNumber: b.timer.state.lapNumber,
                progressFrac: b.timer.state.progressFrac,
                hasStartedLap: b.timer.state.hasStartedLap,
                raceStarted: true,
                finished: b.finished,
                finishTimeMs: b.finishTimeMs,
                bestLapMs: b.timer.state.bestLapMs,
              })),
            ];
            const ranked = rankRacers(entries);
            room.results = ranked.map((r) => ({
              id: r.id,
              name: r.name,
              isBot: !r.isPlayer,
              kartId: r.kartId as KartClassId,
              place: r.place,
              finishTimeMs: r.finishTimeMs,
              bestLapMs: r.bestLapMs,
            }));
            room.phase = 'results';
            broadcastRoomState(room);
          }
        }

        if (wallMs - room.lastSnapshotMs >= SNAP_INTERVAL_MS) {
          room.lastSnapshotMs = wallMs;
          const karts = [];
          for (const p of room.players.values()) {
            const snap = room.world.getKartState(p.id);
            if (snap) karts.push(packKartState(p.id, p.kartId, snap));
          }
          for (const b of room.bots) {
            const snap = room.world.getKartState(b.id);
            if (snap) karts.push(packKartState(b.id, b.kartId, snap));
          }
          const msg: ServerToClientMsg = {
            type: 'snapshot',
            serverTick: room.serverTick,
            serverTimeMs: wallMs,
            phase: room.phase,
            countdownSec: Math.ceil(room.countdownRemS),
            ackSeqs,
            karts,
          };
          for (const p of room.players.values()) {
            sendWithOptionalNetem(p, msg);
          }
        }
      }
    }
  }, 4);
}

export default server;

if (!(process.env.VERCEL || process.env.NOW_REGION)) {
  ensureInitialized()
    .then(() => {
      server.listen(PORT, () => {
        console.log(`[apex-server] listening on http://localhost:${PORT} (ws://localhost:${PORT})`);
      });
    })
    .catch((err) => {
      console.error('[apex-server] fatal error:', err);
      process.exit(1);
    });
}
