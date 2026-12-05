import http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  FIXED_DT,
  KART_CONFIGS,
  KartWorld,
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  SNAPSHOT_RATE_HZ,
  SUNRISE_CIRCUIT,
  initPhysics,
  packKartState,
  sanitizeKartInput,
  type ClientToServerMsg,
  type KartClassId,
  type KartInput,
  type ServerToClientMsg,
} from '@apex/shared';

const PORT = Number(process.env.PORT ?? 3001);
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
};

interface PlayerConn {
  id: string;
  name: string;
  kartId: KartClassId;
  ws: WebSocket;
  latestInput: KartInput;
  lastSeq: number;
  inputQueue: Map<number, KartInput>;
  netemOneWayMs: number;
  netemLossProb: number;
}

type ServerTrackId = 'sunrise-circuit' | 'proving-ground';

interface Room {
  id: string;
  trackId: ServerTrackId;
  world: KartWorld;
  players: Map<string, PlayerConn>;
  serverTick: number;
  lastSnapshotMs: number;
  slotCounter: number;
}

const rooms = new Map<string, Room>();
const sunriseTrimesh = SUNRISE_CIRCUIT.buildCollisionTrimesh();
let nextPlayerNum = 1;

function generateRoomId(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)]!;
  }
  return code;
}

function getOrCreateRoom(requestedId?: string, requestedTrack?: ServerTrackId): Room {
  const id = (requestedId && requestedId.trim().toUpperCase()) || generateRoomId();
  let room = rooms.get(id);
  if (!room) {
    const trackId: ServerTrackId =
      requestedTrack ?? (id.startsWith('FLAT') ? 'proving-ground' : 'sunrise-circuit');
    const world =
      trackId === 'sunrise-circuit'
        ? new KartWorld((x, _y, z) => SUNRISE_CIRCUIT.projectPoint(x, z).surface)
        : new KartWorld();
    if (trackId === 'sunrise-circuit') {
      world.addStaticTrimesh(sunriseTrimesh.vertices, sunriseTrimesh.indices, 'asphalt', 0.25, 0.35);
    } else {
      world.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
    }
    room = {
      id,
      trackId,
      world,
      players: new Map(),
      serverTick: 0,
      lastSnapshotMs: 0,
      slotCounter: 0,
    };
    rooms.set(id, room);
  }
  return room;
}

function sendWithOptionalNetem(player: PlayerConn, msg: ServerToClientMsg): void {
  const raw = JSON.stringify(msg);
  if (player.netemLossProb > 0 && Math.random() < player.netemLossProb) {
    return;
  }
  if (player.netemOneWayMs > 0) {
    const jitter = (Math.random() * 2 - 1) * 6;
    setTimeout(() => {
      if (player.ws.readyState === player.ws.OPEN) {
        player.ws.send(raw);
      }
    }, Math.max(0, player.netemOneWayMs + jitter));
  } else if (player.ws.readyState === player.ws.OPEN) {
    player.ws.send(raw);
  }
}

function sendImmediate(ws: WebSocket, msg: ServerToClientMsg): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

async function main(): Promise<void> {
  await initPhysics();

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          protocolVersion: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          rooms: rooms.size,
        })
      );
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    let boundRoom: Room | null = null;
    let boundPlayer: PlayerConn | null = null;

    ws.on('message', (data) => {
      let msg: ClientToServerMsg;
      try {
        msg = JSON.parse(data.toString()) as ClientToServerMsg;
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
            if (playerRef.ws.readyState === playerRef.ws.OPEN) {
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

        const room = getOrCreateRoom(msg.roomId, msg.trackId);
        if (room.players.size >= 4) {
          sendImmediate(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: 'Room is full (max 4 players)',
          });
          ws.close();
          return;
        }

        const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'pro-shifter-kz';
        const cfg = KART_CONFIGS[kartId];
        const playerId = `p${nextPlayerNum++}`;
        const slot = room.slotCounter++;

        let spawnPos = { x: 0, y: cfg.cogHeightM, z: 10 };
        let spawnYawRad = 0;
        if (room.trackId === 'sunrise-circuit') {
          const grid = SUNRISE_CIRCUIT.getGridPose(slot);
          spawnPos = { x: grid.pos.x, y: grid.pos.y + cfg.cogHeightM + 0.02, z: grid.pos.z };
          spawnYawRad = grid.yawRad;
        } else {
          const spawnX = ((slot % 2) === 0 ? -2.2 : 2.2) + Math.floor(slot / 2) * 0.5;
          const spawnZ = 10 + Math.floor(slot / 2) * 3.2;
          spawnPos = { x: spawnX, y: cfg.cogHeightM, z: spawnZ };
        }

        room.world.addKart({
          id: playerId,
          kartId,
          pos: spawnPos,
          yawRad: spawnYawRad,
        });

        const netemRttMs = Math.max(0, Number(msg.netemRttMs ?? process.env.NETEM_RTT_MS ?? 0));
        const netemLossPct = Math.max(0, Math.min(20, Number(msg.netemLossPct ?? process.env.NETEM_LOSS_PCT ?? 0)));

        const player: PlayerConn = {
          id: playerId,
          name: (msg.name || playerId).slice(0, 20),
          kartId,
          ws,
          latestInput: { ...ZERO_INPUT },
          lastSeq: 0,
          inputQueue: new Map(),
          netemOneWayMs: netemRttMs * 0.5,
          netemLossProb: netemLossPct / 100,
        };

        room.players.set(playerId, player);
        boundRoom = room;
        boundPlayer = player;

        sendImmediate(ws, {
          type: 'welcome',
          protocolVersion: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          playerId,
          roomId: room.id,
          trackId: room.trackId,
          serverTick: room.serverTick,
          kartId,
          spawnPos,
          spawnYawRad,
        });
        return;
      }

      if (msg.type === 'input' && boundPlayer && boundRoom) {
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
          // Cap queue size against flood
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
    });

    ws.on('close', () => {
      if (boundRoom && boundPlayer) {
        boundRoom.players.delete(boundPlayer.id);
        boundRoom.world.removeKart(boundPlayer.id);
        if (boundRoom.players.size === 0) {
          rooms.delete(boundRoom.id);
        }
      }
    });
  });

  // Authoritative 60 Hz fixed-step simulation loop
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

      for (const room of rooms.values()) {
        if (room.players.size === 0) continue;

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
          inputs[p.id] = p.latestInput;
          ackSeqs[p.id] = p.lastSeq;
        }

        // Two 120 Hz substeps per 60 Hz tick
        room.world.step(inputs, FIXED_DT);
        room.world.step(inputs, FIXED_DT);
        room.serverTick += 1;

        if (wallMs - room.lastSnapshotMs >= SNAP_INTERVAL_MS) {
          room.lastSnapshotMs = wallMs;
          const karts = [];
          for (const p of room.players.values()) {
            const snap = room.world.getKartState(p.id);
            if (snap) {
              karts.push(packKartState(p.id, p.kartId, snap));
            }
          }
          const msg: ServerToClientMsg = {
            type: 'snapshot',
            serverTick: room.serverTick,
            serverTimeMs: wallMs,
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

  server.listen(PORT, () => {
    console.log(`[apex-server] listening on http://localhost:${PORT} (ws://localhost:${PORT})`);
  });
}

main().catch((err) => {
  console.error('[apex-server] fatal error:', err);
  process.exit(1);
});
