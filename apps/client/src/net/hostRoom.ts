import Peer, { type DataConnection } from 'peerjs';
import {
  FIXED_DT,
  KART_CONFIGS,
  KartWorld,
  MAX_ROOM_PLAYERS,
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  RaceLapTimer,
  SNAPSHOT_RATE_HZ,
  getTrackById,
  initPhysics,
  packKartState,
  rankRacers,
  sanitizeKartInput,
  type ClientJoinMsg,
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

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
  nitro: false,
};

interface HostPlayerSlot {
  id: string;
  sessionToken: string;
  name: string;
  kartId: KartClassId;
  ready: boolean;
  connected: boolean;
  slotIndex: number;
  isLocalHost: boolean;
  conn: DataConnection | null;
  onLocalMsg?: (msg: ServerToClientMsg) => void;
  latestInput: KartInput;
  lastSeq: number;
  inputQueue: Map<number, KartInput>;
  timer: RaceLapTimer | null;
  finished: boolean;
  finishTimeMs: number | null;
}

export function roomPeerId(roomId: string): string {
  return `apexkart-rm-${roomId.trim().toUpperCase()}`;
}

export function getPeerIceConfig(): { iceServers: RTCIceServer[] } {
  return { iceServers: ICE_SERVERS };
}

/**
 * Host-authoritative WebRTC P2P multiplayer room engine running the exact @apex/shared
 * Rapier + Pacejka simulation at 60 Hz (2x 120 Hz substeps) for up to 5 human players.
 */
export class HostRoomEngine {
  public readonly roomId: string;
  private peer: Peer | null = null;
  private world: KartWorld | null = null;
  private settings: RoomSettings;
  private phase: 'lobby' | 'countdown' | 'racing' | 'results' = 'lobby';
  private countdownRemS = 0;
  private raceElapsedMs = 0;
  private serverTick = 0;
  private lastSnapshotMs = 0;
  private nextPlayerNum = 1;
  private hostId = '';
  private results: RaceResultRow[] = [];
  private readonly players = new Map<string, HostPlayerSlot>();
  private readonly trimeshes = new Map<TrackId, { vertices: Float32Array; indices: Uint32Array }>();
  private loopTimer: number | null = null;
  private disposed = false;

  constructor(roomId: string, initial?: Partial<RoomSettings>) {
    this.roomId = roomId.trim().toUpperCase();
    const trackId: RoomTrackId = initial?.trackId ?? 'sunrise-circuit';
    this.settings = {
      trackId,
      laps:
        typeof initial?.laps === 'number'
          ? Math.max(1, Math.min(12, Math.round(initial.laps)))
          : trackId === 'proving-ground'
            ? 3
            : getTrackById(trackId).def.defaultLaps,
      weather: initial?.weather ?? 'dry',
      timeOfDay: initial?.timeOfDay ?? 'sunrise',
      botsFillEmpty: false,
    };
  }

  public async start(
    hostJoin: ClientJoinMsg,
    onHostMsg: (msg: ServerToClientMsg) => void
  ): Promise<void> {
    await initPhysics();
    if (this.disposed) return;

    this.world = this.buildWorld(this.settings);

    // Open signaling peer with deterministic Room ID so friends connect directly to this Host
    await new Promise<void>((resolve, reject) => {
      const peer = new Peer(roomPeerId(this.roomId), {
        debug: 0,
        config: getPeerIceConfig(),
      });
      this.peer = peer;
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Timed out registering multiplayer room ID.'));
        }
      }, 10000);

      peer.on('open', () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve();
        }
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error(err?.message || `Peer error: ${String((err as { type?: string })?.type)}`));
        }
      });

      peer.on('connection', (conn) => {
        this.bindGuestConnection(conn);
      });
    });

    if (this.disposed) return;

    this.addLocalHostPlayer(hostJoin, onHostMsg);
    this.startSimLoop();
  }

  private buildWorld(settings: RoomSettings): KartWorld {
    if (settings.trackId === 'proving-ground') {
      const kw = new KartWorld();
      kw.setWeather(settings.weather);
      kw.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
      return kw;
    }
    const track = getTrackById(settings.trackId);
    const tid = track.def.id as TrackId;
    let mesh = this.trimeshes.get(tid);
    if (!mesh) {
      mesh = track.buildBarrierTrimesh();
      this.trimeshes.set(tid, mesh);
    }
    const kw = new KartWorld(
      (x, y, z) => track.projectPoint(x, z, y).surface,
      (x, y, z) => track.sampleGround(x, y, z)
    );
    kw.setWeather(settings.weather);
    kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.22, 0.08);
    return kw;
  }

  private getSpawnPose(trackId: RoomTrackId, kartId: KartClassId, slotIndex: number) {
    const cfg = KART_CONFIGS[kartId];
    if (trackId !== 'proving-ground') {
      const track = getTrackById(trackId);
      const grid = track.getGridPose(slotIndex);
      return {
        pos: { x: grid.pos.x, y: grid.pos.y + cfg.cogHeightM + 0.02, z: grid.pos.z },
        yawRad: grid.yawRad,
      };
    }
    const spawnX = (slotIndex % 2 === 0 ? -2.2 : 2.2) + Math.floor(slotIndex / 2) * 0.5;
    const spawnZ = 10 + Math.floor(slotIndex / 2) * 3.2;
    return { pos: { x: spawnX, y: cfg.cogHeightM, z: spawnZ }, yawRad: 0 };
  }

  private addLocalHostPlayer(msg: ClientJoinMsg, onHostMsg: (m: ServerToClientMsg) => void): void {
    const id = `p${this.nextPlayerNum++}`;
    this.hostId = id;
    const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'rookie-rental';
    const spawn = this.getSpawnPose(this.settings.trackId, kartId, 0);
    this.world?.addKart({ id, kartId, pos: spawn.pos, yawRad: spawn.yawRad });

    const track =
      this.settings.trackId === 'proving-ground' ? null : getTrackById(this.settings.trackId);
    const timer = track ? new RaceLapTimer(track) : null;
    if (timer) timer.update(spawn.pos.x, spawn.pos.z, 0, undefined, spawn.pos.y);

    const slot: HostPlayerSlot = {
      id,
      sessionToken: crypto.randomUUID(),
      name: (msg.name || 'Host').trim().slice(0, 18),
      kartId,
      ready: true,
      connected: true,
      slotIndex: 0,
      isLocalHost: true,
      conn: null,
      onLocalMsg: onHostMsg,
      latestInput: { ...ZERO_INPUT },
      lastSeq: 0,
      inputQueue: new Map(),
      timer,
      finished: false,
      finishTimeMs: null,
    };
    this.players.set(id, slot);

    onHostMsg({
      type: 'welcome',
      protocolVersion: PROTOCOL_VERSION,
      physicsVersion: PHYSICS_VERSION,
      playerId: id,
      sessionToken: slot.sessionToken,
      roomId: this.roomId,
      trackId: this.settings.trackId,
      serverTick: this.serverTick,
      kartId,
      spawnPos: spawn.pos,
      spawnYawRad: spawn.yawRad,
      isHost: true,
      phase: this.phase,
      settings: { ...this.settings },
    });
    this.broadcastRoomState();
  }

  private bindGuestConnection(conn: DataConnection): void {
    let boundPlayer: HostPlayerSlot | null = null;

    conn.on('data', (raw) => {
      let msg: ClientToServerMsg;
      try {
        msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ClientToServerMsg;
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        this.sendToConn(conn, {
          type: 'pong',
          clientTimeMs: msg.clientTimeMs,
          serverTimeMs: Date.now(),
        });
        return;
      }

      if (msg.type === 'join') {
        if (msg.protocolVersion !== PROTOCOL_VERSION || msg.physicsVersion !== PHYSICS_VERSION) {
          this.sendToConn(conn, {
            type: 'error',
            code: 'VERSION_MISMATCH',
            message: 'Game version mismatch — refresh page to match host.',
          });
          conn.close();
          return;
        }

        // Handle reconnect via sessionToken
        if (msg.sessionToken) {
          for (const existing of this.players.values()) {
            if (existing.sessionToken === msg.sessionToken && !existing.isLocalHost) {
              existing.conn = conn;
              existing.connected = true;
              boundPlayer = existing;
              const pose = this.world?.getKartPose(existing.id);
              const fallback = this.getSpawnPose(this.settings.trackId, existing.kartId, existing.slotIndex);
              this.sendToConn(conn, {
                type: 'welcome',
                protocolVersion: PROTOCOL_VERSION,
                physicsVersion: PHYSICS_VERSION,
                playerId: existing.id,
                sessionToken: existing.sessionToken,
                roomId: this.roomId,
                trackId: this.settings.trackId,
                serverTick: this.serverTick,
                kartId: existing.kartId,
                spawnPos: pose?.pos ?? fallback.pos,
                spawnYawRad: fallback.yawRad,
                isHost: false,
                phase: this.phase,
                settings: { ...this.settings },
              });
              this.broadcastRoomState();
              return;
            }
          }
        }

        if (this.players.size >= MAX_ROOM_PLAYERS) {
          this.sendToConn(conn, {
            type: 'error',
            code: 'ROOM_FULL',
            message: `Room is full (max ${MAX_ROOM_PLAYERS} players).`,
          });
          conn.close();
          return;
        }

        if (this.phase !== 'lobby') {
          this.sendToConn(conn, {
            type: 'error',
            code: 'RACE_IN_PROGRESS',
            message: 'Race already in progress — wait for host to return to lobby.',
          });
          conn.close();
          return;
        }

        const slotIdx = this.findFreeSlotIndex();
        const playerId = `p${this.nextPlayerNum++}`;
        const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'rookie-rental';
        const spawn = this.getSpawnPose(this.settings.trackId, kartId, slotIdx);
        this.world?.addKart({ id: playerId, kartId, pos: spawn.pos, yawRad: spawn.yawRad });

        const track =
          this.settings.trackId === 'proving-ground' ? null : getTrackById(this.settings.trackId);
        const timer = track ? new RaceLapTimer(track) : null;
        if (timer) timer.update(spawn.pos.x, spawn.pos.z, 0, undefined, spawn.pos.y);

        const guest: HostPlayerSlot = {
          id: playerId,
          sessionToken: crypto.randomUUID(),
          name: (msg.name || `Driver ${slotIdx + 1}`).trim().slice(0, 18),
          kartId,
          ready: false,
          connected: true,
          slotIndex: slotIdx,
          isLocalHost: false,
          conn,
          latestInput: { ...ZERO_INPUT },
          lastSeq: 0,
          inputQueue: new Map(),
          timer,
          finished: false,
          finishTimeMs: null,
        };
        this.players.set(playerId, guest);
        boundPlayer = guest;

        this.sendToConn(conn, {
          type: 'welcome',
          protocolVersion: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          playerId,
          sessionToken: guest.sessionToken,
          roomId: this.roomId,
          trackId: this.settings.trackId,
          serverTick: this.serverTick,
          kartId,
          spawnPos: spawn.pos,
          spawnYawRad: spawn.yawRad,
          isHost: false,
          phase: this.phase,
          settings: { ...this.settings },
        });
        this.broadcastRoomState();
        return;
      }

      if (!boundPlayer) return;
      this.handlePlayerMessage(boundPlayer, msg);
    });

    conn.on('close', () => {
      if (!boundPlayer) return;
      if (this.phase === 'lobby') {
        this.players.delete(boundPlayer.id);
        this.world?.removeKart(boundPlayer.id);
      } else {
        boundPlayer.connected = false;
        boundPlayer.conn = null;
      }
      this.broadcastRoomState();
    });
  }

  private findFreeSlotIndex(): number {
    const used = new Set(Array.from(this.players.values()).map((p) => p.slotIndex));
    for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
      if (!used.has(i)) return i;
    }
    return this.players.size;
  }

  public handleHostLocalMessage(msg: ClientToServerMsg): void {
    const hostPlayer = this.players.get(this.hostId);
    if (!hostPlayer) return;
    if (msg.type === 'ping') {
      hostPlayer.onLocalMsg?.({
        type: 'pong',
        clientTimeMs: msg.clientTimeMs,
        serverTimeMs: Date.now(),
      });
      return;
    }
    this.handlePlayerMessage(hostPlayer, msg);
  }

  private handlePlayerMessage(player: HostPlayerSlot, msg: ClientToServerMsg): void {
    if (msg.type === 'lobby_update') {
      if (typeof msg.ready === 'boolean') player.ready = msg.ready;
      if (typeof msg.name === 'string' && msg.name.trim()) {
        player.name = msg.name.trim().slice(0, 18);
      }
      if (msg.kartId && KART_CONFIGS[msg.kartId] && this.phase === 'lobby') {
        player.kartId = msg.kartId;
      }
      if (msg.settings && player.id === this.hostId && this.phase === 'lobby') {
        const s = msg.settings;
        if (s.trackId) this.settings.trackId = s.trackId;
        if (typeof s.laps === 'number') {
          this.settings.laps = Math.max(1, Math.min(12, Math.round(s.laps)));
        }
        if (s.weather) this.settings.weather = s.weather;
        if (s.timeOfDay) this.settings.timeOfDay = s.timeOfDay;
        this.settings.botsFillEmpty = false;
      }
      this.broadcastRoomState();
      return;
    }

    if (msg.type === 'start_race' && player.id === this.hostId) {
      const all = Array.from(this.players.values());
      if (all.length >= 2 && !all.every((p) => p.ready)) {
        player.onLocalMsg?.({
          type: 'error',
          code: 'PLAYERS_NOT_READY',
          message: 'Wait until all joined players click Ready.',
        });
        return;
      }
      this.startMatch();
      return;
    }

    if (msg.type === 'rematch' && player.id === this.hostId) {
      this.phase = 'lobby';
      this.results = [];
      for (const p of this.players.values()) {
        p.ready = p.id === this.hostId;
      }
      this.broadcastRoomState();
      return;
    }

    if (msg.type === 'input') {
      if (Array.isArray(msg.redundant)) {
        for (const r of msg.redundant) {
          if (typeof r.seq === 'number' && r.seq > player.lastSeq && !player.inputQueue.has(r.seq)) {
            player.inputQueue.set(r.seq, sanitizeKartInput(r));
          }
        }
      }
      if (typeof msg.seq === 'number' && msg.seq > player.lastSeq) {
        player.inputQueue.set(msg.seq, sanitizeKartInput(msg));
      }
      if (player.inputQueue.size > 48) {
        const keys = Array.from(player.inputQueue.keys()).sort((a, b) => a - b);
        while (player.inputQueue.size > 32 && keys.length > 0) {
          player.inputQueue.delete(keys.shift()!);
        }
      }
    }
  }

  private startMatch(): void {
    this.world = this.buildWorld(this.settings);
    this.results = [];
    this.raceElapsedMs = 0;
    this.phase = this.settings.trackId === 'proving-ground' ? 'racing' : 'countdown';
    this.countdownRemS = this.phase === 'countdown' ? 3.0 : 0;

    const track =
      this.settings.trackId === 'proving-ground' ? null : getTrackById(this.settings.trackId);
    let slot = 0;
    for (const p of this.players.values()) {
      p.slotIndex = slot++;
      const spawn = this.getSpawnPose(this.settings.trackId, p.kartId, p.slotIndex);
      this.world.addKart({ id: p.id, kartId: p.kartId, pos: spawn.pos, yawRad: spawn.yawRad });
      p.finished = false;
      p.finishTimeMs = null;
      p.latestInput = { ...ZERO_INPUT };
      p.lastSeq = 0;
      p.inputQueue.clear();
      p.timer = track ? new RaceLapTimer(track) : null;
      if (p.timer) {
        p.timer.update(spawn.pos.x, spawn.pos.z, 0, undefined, spawn.pos.y);
      }

      this.sendToPlayer(p, {
        type: 'welcome',
        protocolVersion: PROTOCOL_VERSION,
        physicsVersion: PHYSICS_VERSION,
        playerId: p.id,
        sessionToken: p.sessionToken,
        roomId: this.roomId,
        trackId: this.settings.trackId,
        serverTick: this.serverTick,
        kartId: p.kartId,
        spawnPos: spawn.pos,
        spawnYawRad: spawn.yawRad,
        isHost: p.id === this.hostId,
        phase: this.phase,
        settings: { ...this.settings },
      });
    }

    this.broadcastRoomState();
    this.broadcastSnapshot(Date.now(), {});
  }

  private startSimLoop(): void {
    const TICK_MS = 1000 / 60;
    const SNAP_INTERVAL_MS = 1000 / SNAPSHOT_RATE_HZ;
    let lastTime = performance.now();
    let accum = 0;

    this.loopTimer = window.setInterval(() => {
      if (this.disposed || !this.world) return;
      const now = performance.now();
      accum = Math.min(accum + (now - lastTime), 80);
      lastTime = now;

      while (accum >= TICK_MS) {
        accum -= TICK_MS;
        if (this.phase === 'lobby' || this.phase === 'results') {
          continue;
        }

        const tickDt = 1 / 60;
        if (this.phase === 'countdown') {
          this.countdownRemS = Math.max(0, this.countdownRemS - tickDt);
          if (this.countdownRemS <= 0) {
            this.phase = 'racing';
            this.broadcastRoomState();
          }
        } else {
          this.raceElapsedMs += tickDt * 1000;
        }

        const inputs: Record<string, KartInput> = {};
        const ackSeqs: Record<string, number> = {};
        for (const p of this.players.values()) {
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
            this.phase === 'countdown'
              ? { throttle: 0, brake: 0.5, steer: 0, shiftUp: false, shiftDown: false }
              : p.latestInput;
          ackSeqs[p.id] = p.lastSeq;
        }

        this.world.step(inputs, FIXED_DT);
        this.world.step(inputs, FIXED_DT);
        this.serverTick += 1;

        const track =
          this.settings.trackId === 'proving-ground' ? null : getTrackById(this.settings.trackId);
        if (this.phase === 'racing' && track) {
          for (const p of this.players.values()) {
            const pose = this.world.getKartPose(p.id);
            if (pose && p.timer && !p.finished) {
              p.timer.update(pose.pos.x, pose.pos.z, tickDt, undefined, pose.pos.y);
              if (p.timer.state.lapNumber > this.settings.laps) {
                p.finished = true;
                p.finishTimeMs = this.raceElapsedMs;
              }
            }
          }

          const allFinished =
            this.players.size > 0 && Array.from(this.players.values()).every((p) => p.finished);
          if (allFinished) {
            const ranked = rankRacers(
              Array.from(this.players.values()).map((p) => ({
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
              }))
            );
            this.results = ranked.map((r) => ({
              id: r.id,
              name: r.name,
              isBot: false,
              kartId: r.kartId as KartClassId,
              place: r.place,
              finishTimeMs: r.finishTimeMs,
              bestLapMs: r.bestLapMs,
            }));
            this.phase = 'results';
            this.broadcastRoomState();
          }
        }

        const wallMs = Date.now();
        if (wallMs - this.lastSnapshotMs >= SNAP_INTERVAL_MS) {
          this.broadcastSnapshot(wallMs, ackSeqs);
        }
      }
    }, 8);
  }

  private broadcastSnapshot(wallMs: number, ackSeqs: Record<string, number>): void {
    if (!this.world) return;
    this.lastSnapshotMs = wallMs;
    const karts = [];
    for (const p of this.players.values()) {
      const snap = this.world.getKartState(p.id);
      if (snap) karts.push(packKartState(p.id, p.kartId, snap));
    }
    const msg: ServerToClientMsg = {
      type: 'snapshot',
      serverTick: this.serverTick,
      serverTimeMs: wallMs,
      phase: this.phase,
      countdownSec: Math.ceil(this.countdownRemS),
      ackSeqs,
      karts,
    };
    for (const p of this.players.values()) {
      this.sendToPlayer(p, msg);
    }
  }

  private broadcastRoomState(): void {
    const players: LobbyPlayerInfo[] = [];
    for (const p of this.players.values()) {
      players.push({
        id: p.id,
        name: p.name,
        kartId: p.kartId,
        ready: p.ready,
        isHost: p.id === this.hostId,
        connected: p.connected,
        slotIndex: p.slotIndex,
      });
    }
    const msg: ServerRoomStateMsg = {
      type: 'room_state',
      roomId: this.roomId,
      phase: this.phase,
      countdownSec: Math.ceil(this.countdownRemS),
      hostId: this.hostId,
      settings: { ...this.settings },
      players,
      results: this.results,
    };
    for (const p of this.players.values()) {
      this.sendToPlayer(p, msg);
    }
  }

  private sendToPlayer(player: HostPlayerSlot, msg: ServerToClientMsg): void {
    if (player.isLocalHost) {
      player.onLocalMsg?.(msg);
    } else if (player.conn && player.conn.open) {
      player.conn.send(msg);
    }
  }

  private sendToConn(conn: DataConnection, msg: ServerToClientMsg): void {
    if (conn.open) {
      conn.send(msg);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    for (const p of this.players.values()) {
      p.conn?.close();
    }
    this.players.clear();
    this.peer?.destroy();
    this.peer = null;
  }
}
