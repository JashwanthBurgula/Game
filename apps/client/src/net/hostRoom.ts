import Peer, { type DataConnection } from 'peerjs';
import {
  KART_CONFIGS,
  MAX_ROOM_PLAYERS,
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  SNAPSHOT_RATE_HZ,
  clamp,
  getTrackById,
  packKartState,
  rankRacers,
  type ClientJoinMsg,
  type ClientToServerMsg,
  type KartClassId,
  type LobbyPlayerInfo,
  type QuantizedKartState,
  type RaceResultRow,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type ServerToClientMsg,
  type Vec3,
} from '@apex/shared';
import { createInitialDrivetrainState } from '@apex/shared';
import { MQTT_RELAY_BROKERS, WssMqttClient, roomRelayTopics } from './wssRelay.js';

export type RoomTransportKind = 'bc' | 'webrtc' | 'relay';

const TRANSPORT_RANK: Record<RoomTransportKind, number> = {
  relay: 1,
  webrtc: 2,
  bc: 3,
};

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

interface HostPlayerSlot {
  id: string;
  guestUid: string;
  sessionToken: string;
  name: string;
  kartId: KartClassId;
  ready: boolean;
  connected: boolean;
  slotIndex: number;
  isLocalHost: boolean;
  transport: RoomTransportKind;
  relayBrokerUrl?: string;
  conn: DataConnection | null;
  sendFn?: (msg: ServerToClientMsg) => void;
  onLocalMsg?: (msg: ServerToClientMsg) => void;
  spawnPos: Vec3;
  spawnYawRad: number;
  latestState: QuantizedKartState;
  lastStateSeq: number;
  lapNumber: number;
  progressFrac: number;
  hasStartedLap: boolean;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export function roomPeerId(roomId: string): string {
  return `apexkart-rm-${roomId.trim().toUpperCase()}`;
}

export function roomBroadcastChannelName(roomId: string): string {
  return `apexkart-bc-${roomId.trim().toUpperCase()}`;
}

export function getPeerIceConfig(): { iceServers: RTCIceServer[] } {
  return { iceServers: ICE_SERVERS };
}

function makeInitialQuantizedState(
  id: string,
  kartId: KartClassId,
  pos: Vec3,
  yawRad: number
): QuantizedKartState {
  const halfYaw = yawRad * 0.5;
  const cfg = KART_CONFIGS[kartId];
  return packKartState(id, kartId, {
    pos,
    rot: { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) },
    linvel: { x: 0, y: 0, z: 0 },
    angvel: { x: 0, y: 0, z: 0 },
    steerAngleRad: 0,
    prevLatG: 0,
    drivetrain: createInitialDrivetrainState(cfg),
    wheelCompression: [0, 0, 0, 0],
    wheelSpinAngle: [0, 0, 0, 0],
    wheelTempC: [25, 25, 25, 25],
    wheelWear: [0, 0, 0, 0],
    prevShiftUp: false,
    prevShiftDown: false,
  });
}

function sanitizeIncomingKartState(
  id: string,
  kartId: KartClassId,
  raw: QuantizedKartState
): QuantizedKartState | null {
  if (
    !raw ||
    !Number.isFinite(raw.px) ||
    !Number.isFinite(raw.py) ||
    !Number.isFinite(raw.pz) ||
    !Number.isFinite(raw.qx) ||
    !Number.isFinite(raw.qy) ||
    !Number.isFinite(raw.qz) ||
    !Number.isFinite(raw.qw) ||
    !Number.isFinite(raw.vx) ||
    !Number.isFinite(raw.vy) ||
    !Number.isFinite(raw.vz)
  ) {
    return null;
  }
  const speedMps = Math.hypot(raw.vx, raw.vy, raw.vz) / 1000;
  if (speedMps > 75) {
    return null;
  }
  return {
    id,
    kartId,
    px: Math.round(clamp(raw.px, -5_000_000, 5_000_000)),
    py: Math.round(clamp(raw.py, -500_000, 500_000)),
    pz: Math.round(clamp(raw.pz, -5_000_000, 5_000_000)),
    qx: Math.round(clamp(raw.qx, -10000, 10000)),
    qy: Math.round(clamp(raw.qy, -10000, 10000)),
    qz: Math.round(clamp(raw.qz, -10000, 10000)),
    qw: Math.round(clamp(raw.qw, -10000, 10000)),
    vx: Math.round(clamp(raw.vx, -75_000, 75_000)),
    vy: Math.round(clamp(raw.vy, -75_000, 75_000)),
    vz: Math.round(clamp(raw.vz, -75_000, 75_000)),
    ax: Math.round(clamp(Number.isFinite(raw.ax) ? raw.ax : 0, -50_000, 50_000)),
    ay: Math.round(clamp(Number.isFinite(raw.ay) ? raw.ay : 0, -50_000, 50_000)),
    az: Math.round(clamp(Number.isFinite(raw.az) ? raw.az : 0, -50_000, 50_000)),
    st: Math.round(clamp(Number.isFinite(raw.st) ? raw.st : 0, -10000, 10000)),
    lg: Math.round(clamp(Number.isFinite(raw.lg) ? raw.lg : 0, -20_000, 20_000)),
    rpm: Math.round(clamp(Number.isFinite(raw.rpm) ? raw.rpm : 1500, 0, 25000)),
    gear: Math.round(clamp(Number.isFinite(raw.gear) ? raw.gear : 1, 0, 8)),
    rw: Math.round(clamp(Number.isFinite(raw.rw) ? raw.rw : 0, -50_000, 50_000)),
    ce: Math.round(clamp(Number.isFinite(raw.ce) ? raw.ce : 0, 0, 1000)),
  };
}

/**
 * Lightweight Host-Authoritative Room Director & Relay for up to 6 human players.
 * Each racer simulates their own kart at locked 60 FPS (zero rewind snaps, zero duplicate Rapier CPU load on Host)
 * while Host runs the authoritative lobby, countdown, lap ranking, podium results, and adaptive 16-25 Hz snapshots.
 */
export class HostRoomEngine {
  public readonly roomId: string;
  private peer: Peer | null = null;
  private bc: BroadcastChannel | null = null;
  private relayClients: WssMqttClient[] = [];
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
  private loopTimer: number | null = null;
  private tickWorker: Worker | null = null;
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
    if (this.disposed) return;

    this.addLocalHostPlayer(hostJoin, onHostMsg);
    this.setupBroadcastChannel();
    this.setupWssRelays();
    this.setupPeerJs();
    this.startDirectorLoop();
  }

  private setupBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(roomBroadcastChannelName(this.roomId));
      this.bc = bc;
      bc.onmessage = (ev) => {
        const env = ev.data as { clientUid?: string; leave?: boolean; msg?: ClientToServerMsg } | null;
        if (!env || !env.clientUid) return;
        const cid = env.clientUid;
        if (env.leave) {
          this.handleGuestDisconnect(cid, 'bc');
          return;
        }
        if (!env.msg) return;
        this.handleIncomingGuestMsg('bc', cid, env.msg, (reply) => {
          try {
            bc.postMessage({ targetUid: cid, msg: reply });
          } catch {
            // ignore
          }
        });
      };
    } catch {
      // ignore
    }
  }

  private setupWssRelays(): void {
    const topics = roomRelayTopics(this.roomId);
    for (const brokerUrl of MQTT_RELAY_BROKERS) {
      const client = new WssMqttClient(
        brokerUrl,
        `ak_h_${this.roomId}_${Math.random().toString(36).slice(2, 8)}`
      );
      client.subscribe(topics.c2hWildcard);
      client.onMessage((topic, payloadStr) => {
        if (this.disposed) return;
        const parts = topic.split('/');
        const clientUid = parts[parts.length - 1] || '';
        if (!clientUid) return;
        let parsed: { leave?: boolean; msg?: ClientToServerMsg } | ClientToServerMsg;
        try {
          parsed = JSON.parse(payloadStr) as { leave?: boolean; msg?: ClientToServerMsg } | ClientToServerMsg;
        } catch {
          return;
        }
        if (typeof parsed === 'object' && parsed && 'leave' in parsed && parsed.leave) {
          this.handleGuestDisconnect(clientUid, 'relay');
          return;
        }
        const rawMsg =
          typeof parsed === 'object' && parsed && 'msg' in parsed && parsed.msg
            ? parsed.msg
            : (parsed as ClientToServerMsg);
        this.handleIncomingGuestMsg(
          'relay',
          clientUid,
          rawMsg,
          (reply) => {
            client.publish(topics.h2c(clientUid), reply);
          },
          undefined,
          brokerUrl
        );
      });
      client.connect();
      this.relayClients.push(client);
    }
  }

  private setupPeerJs(): void {
    try {
      const peer = new Peer(roomPeerId(this.roomId), {
        debug: 0,
        config: getPeerIceConfig(),
      });
      this.peer = peer;

      peer.on('disconnected', () => {
        if (!this.disposed && !peer.destroyed) {
          window.setTimeout(() => {
            if (!this.disposed && !peer.destroyed && peer.disconnected) {
              try {
                peer.reconnect();
              } catch {
                // ignore
              }
            }
          }, 800);
        }
      });

      peer.on('error', () => {
        // Non-fatal: BroadcastChannel & WSS Relay remain active
      });

      peer.on('connection', (conn) => {
        this.bindGuestWebRtcConnection(conn);
      });
    } catch {
      // Non-fatal
    }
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
    const spawnX = (slotIndex % 2 === 0 ? -2.2 : 2.2) + Math.floor(slotIndex / 2) * 0.3;
    const spawnZ = 10 + Math.floor(slotIndex / 2) * 3.4;
    return { pos: { x: spawnX, y: cfg.cogHeightM, z: spawnZ }, yawRad: 0 };
  }

  private addLocalHostPlayer(msg: ClientJoinMsg, onHostMsg: (m: ServerToClientMsg) => void): void {
    const id = `p${this.nextPlayerNum++}`;
    this.hostId = id;
    const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'rookie-rental';
    const spawn = this.getSpawnPose(this.settings.trackId, kartId, 0);

    const slot: HostPlayerSlot = {
      id,
      guestUid: 'host',
      sessionToken: crypto.randomUUID(),
      name: (msg.name || 'Host').trim().slice(0, 18),
      kartId,
      ready: true,
      connected: true,
      slotIndex: 0,
      isLocalHost: true,
      transport: 'bc',
      conn: null,
      onLocalMsg: onHostMsg,
      spawnPos: spawn.pos,
      spawnYawRad: spawn.yawRad,
      latestState: makeInitialQuantizedState(id, kartId, spawn.pos, spawn.yawRad),
      lastStateSeq: 0,
      lapNumber: 1,
      progressFrac: 0,
      hasStartedLap: false,
      finished: false,
      finishTimeMs: null,
      bestLapMs: null,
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
      authoritativeLocal: true,
      phase: this.phase,
      settings: { ...this.settings },
    });
    this.broadcastRoomState();
  }

  private bindGuestWebRtcConnection(conn: DataConnection): void {
    let guestUid = `rtc_${conn.peer}`;
    conn.on('data', (raw) => {
      let msg: ClientToServerMsg;
      try {
        msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ClientToServerMsg;
      } catch {
        return;
      }
      if (msg.type === 'join' && msg.clientUid) {
        guestUid = msg.clientUid;
      }
      this.handleIncomingGuestMsg(
        'webrtc',
        guestUid,
        msg,
        (reply) => {
          if (conn.open) conn.send(reply);
        },
        conn
      );
    });

    conn.on('close', () => {
      this.handleGuestDisconnect(guestUid, 'webrtc');
    });
  }

  private findPlayerByGuest(guestUid: string, sessionToken?: string): HostPlayerSlot | undefined {
    for (const p of this.players.values()) {
      if (p.isLocalHost) continue;
      if (guestUid && p.guestUid === guestUid) return p;
      if (sessionToken && p.sessionToken === sessionToken) return p;
    }
    return undefined;
  }

  private handleGuestDisconnect(guestUid: string, transport: RoomTransportKind): void {
    const player = this.findPlayerByGuest(guestUid);
    if (!player || player.transport !== transport) return;
    if (this.phase === 'lobby') {
      this.players.delete(player.id);
    } else {
      player.connected = false;
      player.conn = null;
      player.sendFn = undefined;
    }
    this.broadcastRoomState();
  }

  private handleIncomingGuestMsg(
    transport: RoomTransportKind,
    guestUid: string,
    msg: ClientToServerMsg,
    sendFn: (reply: ServerToClientMsg) => void,
    conn?: DataConnection,
    relayBrokerUrl?: string
  ): void {
    if (msg.type === 'ping') {
      sendFn({
        type: 'pong',
        clientTimeMs: msg.clientTimeMs,
        serverTimeMs: Date.now(),
      });
      return;
    }

    if (msg.type === 'join') {
      if (msg.protocolVersion !== PROTOCOL_VERSION || msg.physicsVersion !== PHYSICS_VERSION) {
        sendFn({
          type: 'error',
          code: 'VERSION_MISMATCH',
          message: 'Game version mismatch — refresh page to match host.',
        });
        conn?.close();
        return;
      }

      const uid = msg.clientUid || guestUid;
      const existing = this.findPlayerByGuest(uid, msg.sessionToken);
      if (existing) {
        if (TRANSPORT_RANK[transport] >= TRANSPORT_RANK[existing.transport]) {
          existing.transport = transport;
          existing.sendFn = sendFn;
          existing.conn = conn ?? existing.conn;
          existing.relayBrokerUrl = relayBrokerUrl;
        }
        existing.connected = true;
        existing.guestUid = uid;
        sendFn({
          type: 'welcome',
          protocolVersion: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          playerId: existing.id,
          sessionToken: existing.sessionToken,
          roomId: this.roomId,
          trackId: this.settings.trackId,
          serverTick: this.serverTick,
          kartId: existing.kartId,
          spawnPos: existing.spawnPos,
          spawnYawRad: existing.spawnYawRad,
          isHost: false,
          authoritativeLocal: true,
          phase: this.phase,
          settings: { ...this.settings },
        });
        this.broadcastRoomState();
        return;
      }

      if (this.players.size >= MAX_ROOM_PLAYERS) {
        sendFn({
          type: 'error',
          code: 'ROOM_FULL',
          message: `Room is full (max ${MAX_ROOM_PLAYERS} players).`,
        });
        conn?.close();
        return;
      }

      if (this.phase !== 'lobby') {
        sendFn({
          type: 'error',
          code: 'RACE_IN_PROGRESS',
          message: 'Race already in progress — wait for host to return to lobby.',
        });
        conn?.close();
        return;
      }

      const slotIdx = this.findFreeSlotIndex();
      const playerId = `p${this.nextPlayerNum++}`;
      const kartId: KartClassId = KART_CONFIGS[msg.kartId] ? msg.kartId : 'rookie-rental';
      const spawn = this.getSpawnPose(this.settings.trackId, kartId, slotIdx);

      const guest: HostPlayerSlot = {
        id: playerId,
        guestUid: uid,
        sessionToken: crypto.randomUUID(),
        name: (msg.name || `Driver ${slotIdx + 1}`).trim().slice(0, 18),
        kartId,
        ready: false,
        connected: true,
        slotIndex: slotIdx,
        isLocalHost: false,
        transport,
        relayBrokerUrl,
        conn: conn ?? null,
        sendFn,
        spawnPos: spawn.pos,
        spawnYawRad: spawn.yawRad,
        latestState: makeInitialQuantizedState(playerId, kartId, spawn.pos, spawn.yawRad),
        lastStateSeq: 0,
        lapNumber: 1,
        progressFrac: 0,
        hasStartedLap: false,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      };
      this.players.set(playerId, guest);

      sendFn({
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
        authoritativeLocal: true,
        phase: this.phase,
        settings: { ...this.settings },
      });
      this.broadcastRoomState();
      return;
    }

    const player = this.findPlayerByGuest(guestUid);
    if (!player) return;
    this.handlePlayerMessage(player, msg);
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
        p.lastStateSeq = 0;
        p.finished = false;
        p.finishTimeMs = null;
        p.lapNumber = 1;
        p.progressFrac = 0;
        p.hasStartedLap = false;
      }
      this.broadcastRoomState();
      return;
    }

    if (msg.type === 'client_state') {
      if (this.phase !== 'racing') return;
      if (typeof msg.seq !== 'number' || msg.seq <= player.lastStateSeq) return;
      const sanitized = sanitizeIncomingKartState(player.id, player.kartId, msg.state);
      if (!sanitized) return;

      player.lastStateSeq = msg.seq;
      player.latestState = sanitized;
      player.lapNumber = Math.max(1, Math.min(99, Math.round(msg.lapNumber || 1)));
      player.progressFrac = clamp(Number.isFinite(msg.progressFrac) ? msg.progressFrac : 0, 0, 1);
      player.hasStartedLap = Boolean(msg.hasStartedLap);
      if (typeof msg.bestLapMs === 'number' && Number.isFinite(msg.bestLapMs) && msg.bestLapMs > 1000) {
        player.bestLapMs = msg.bestLapMs;
      }

      if (!player.finished && (msg.finished || player.lapNumber > this.settings.laps)) {
        player.finished = true;
        player.finishTimeMs = this.raceElapsedMs;
        this.checkRaceFinished();
      }
    }
  }

  private checkRaceFinished(): void {
    const racers = Array.from(this.players.values());
    const activeRacers = racers.filter((p) => p.connected || p.finished);
    if (activeRacers.length === 0) return;
    if (!activeRacers.every((p) => p.finished)) return;

    const ranked = rankRacers(
      racers.map((p) => ({
        id: p.id,
        name: p.name,
        isPlayer: true,
        kartId: p.kartId,
        lapNumber: p.lapNumber,
        progressFrac: p.progressFrac,
        hasStartedLap: p.hasStartedLap,
        raceStarted: true,
        finished: p.finished,
        finishTimeMs: p.finishTimeMs,
        bestLapMs: p.bestLapMs,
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

  private startMatch(): void {
    this.results = [];
    this.raceElapsedMs = 0;
    this.serverTick = 0;
    this.lastSnapshotMs = 0;
    this.phase = this.settings.trackId === 'proving-ground' ? 'racing' : 'countdown';
    this.countdownRemS = this.phase === 'countdown' ? 3.0 : 0;

    let slot = 0;
    for (const p of this.players.values()) {
      p.slotIndex = slot++;
      const spawn = this.getSpawnPose(this.settings.trackId, p.kartId, p.slotIndex);
      p.spawnPos = spawn.pos;
      p.spawnYawRad = spawn.yawRad;
      p.latestState = makeInitialQuantizedState(p.id, p.kartId, spawn.pos, spawn.yawRad);
      p.lastStateSeq = 0;
      p.lapNumber = 1;
      p.progressFrac = 0;
      p.hasStartedLap = false;
      p.finished = false;
      p.finishTimeMs = null;
      p.bestLapMs = null;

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
        authoritativeLocal: true,
        phase: this.phase,
        settings: { ...this.settings },
      });
    }

    this.broadcastRoomState();
    this.broadcastSnapshot(Date.now());
  }

  private startDirectorLoop(): void {
    let lastTime = performance.now();

    const stepDirector = () => {
      if (this.disposed) return;
      const now = performance.now();
      const dtSec = Math.min((now - lastTime) * 0.001, 0.1);
      lastTime = now;

      if (this.phase === 'lobby' || this.phase === 'results') {
        return;
      }

      if (this.phase === 'countdown') {
        const prevCeil = Math.ceil(this.countdownRemS);
        this.countdownRemS = Math.max(0, this.countdownRemS - dtSec);
        const nextCeil = Math.ceil(this.countdownRemS);
        if (this.countdownRemS <= 0) {
          this.phase = 'racing';
          this.broadcastRoomState();
          this.broadcastSnapshot(Date.now());
          return;
        }
        if (nextCeil !== prevCeil) {
          this.broadcastSnapshot(Date.now());
        }
        return;
      }

      this.raceElapsedMs += dtSec * 1000;
      this.serverTick += 1;

      const hasRelayGuest = Array.from(this.players.values()).some(
        (p) => !p.isLocalHost && p.transport === 'relay'
      );
      const targetHz = hasRelayGuest
        ? this.players.size >= 4
          ? 16
          : 20
        : SNAPSHOT_RATE_HZ;
      const intervalMs = 1000 / targetHz;
      const wallMs = Date.now();
      if (wallMs - this.lastSnapshotMs >= intervalMs) {
        this.broadcastSnapshot(wallMs);
      }
    };

    try {
      const worker = new Worker(new URL('./hostTickWorker.ts', import.meta.url), { type: 'module' });
      this.tickWorker = worker;
      worker.onmessage = stepDirector;
      worker.postMessage({ cmd: 'start', intervalMs: 16 });
    } catch {
      this.loopTimer = window.setInterval(stepDirector, 16);
    }
  }

  private broadcastSnapshot(wallMs: number): void {
    this.lastSnapshotMs = wallMs;
    const karts: QuantizedKartState[] = [];
    const ackSeqs: Record<string, number> = {};
    for (const p of this.players.values()) {
      karts.push(p.latestState);
      ackSeqs[p.id] = p.lastStateSeq;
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

    const topics = roomRelayTopics(this.roomId);
    const activeRelayBrokers = new Set<string>();
    for (const p of this.players.values()) {
      if (p.isLocalHost) {
        p.onLocalMsg?.(msg);
      } else if (p.transport === 'relay') {
        if (p.relayBrokerUrl) activeRelayBrokers.add(p.relayBrokerUrl);
      } else {
        p.sendFn?.(msg);
      }
    }
    if (activeRelayBrokers.size > 0) {
      for (const rc of this.relayClients) {
        if (activeRelayBrokers.has(rc.brokerUrl)) {
          rc.publish(topics.bcast, msg);
        }
      }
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
    const topics = roomRelayTopics(this.roomId);
    const activeRelayBrokers = new Set<string>();
    for (const p of this.players.values()) {
      if (p.isLocalHost) {
        p.onLocalMsg?.(msg);
      } else if (p.transport === 'relay') {
        if (p.relayBrokerUrl) activeRelayBrokers.add(p.relayBrokerUrl);
      } else {
        p.sendFn?.(msg);
      }
    }
    if (activeRelayBrokers.size > 0) {
      for (const rc of this.relayClients) {
        if (activeRelayBrokers.has(rc.brokerUrl)) {
          rc.publish(topics.bcast, msg);
        }
      }
    }
  }

  private sendToPlayer(player: HostPlayerSlot, msg: ServerToClientMsg): void {
    if (player.isLocalHost) {
      player.onLocalMsg?.(msg);
    } else {
      player.sendFn?.(msg);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.tickWorker) {
      try {
        this.tickWorker.postMessage({ cmd: 'stop' });
        this.tickWorker.terminate();
      } catch {
        // ignore
      }
      this.tickWorker = null;
    }
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    for (const p of this.players.values()) {
      p.conn?.close();
    }
    this.players.clear();
    try {
      this.bc?.close();
    } catch {
      // ignore
    }
    this.bc = null;
    for (const rc of this.relayClients) {
      rc.close();
    }
    this.relayClients = [];
    this.peer?.destroy();
    this.peer = null;
  }
}
