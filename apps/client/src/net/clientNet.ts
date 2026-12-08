import {
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  RemoteKartInterpolator,
  unpackKartState,
  type ClientToServerMsg,
  type InterpolatedRemoteKart,
  type KartClassId,
  type KartInput,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type ServerToClientMsg,
  type ServerWelcomeMsg,
  type UnpackedKartState,
} from '@apex/shared';

export interface NetStats {
  connected: boolean;
  roomId: string;
  playerId: string;
  rttMs: number;
  remoteCount: number;
  lastError: string | null;
}

export class GameNetClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  public readonly interpolator = new RemoteKartInterpolator();
  public welcome: ServerWelcomeMsg | null = null;
  public roomState: ServerRoomStateMsg | null = null;
  public stats: NetStats = {
    connected: false,
    roomId: '',
    playerId: '',
    rttMs: 0,
    remoteCount: 0,
    lastError: null,
  };

  private onWelcomeCb?: (w: ServerWelcomeMsg) => void;
  private onRoomStateCb?: (r: ServerRoomStateMsg) => void;
  private onSnapshotMetaCb?: (phase: 'lobby' | 'countdown' | 'racing' | 'results', countdownSec: number) => void;
  private onReconcileCb?: (ackSeq: number, mine: UnpackedKartState) => void;
  private recentInputs: Array<{ seq: number } & KartInput> = [];

  private getTokenStorageKey(roomId: string): string {
    return `apex_kart_session_${roomId}`;
  }

  public connect(opts: {
    url: string;
    roomId: string;
    trackId: RoomTrackId;
    name: string;
    kartId: KartClassId;
    lobbyMode?: boolean;
    netemRttMs?: number;
    netemLossPct?: number;
    onWelcome: (w: ServerWelcomeMsg) => void;
    onRoomState?: (r: ServerRoomStateMsg) => void;
    onSnapshotMeta?: (phase: 'lobby' | 'countdown' | 'racing' | 'results', countdownSec: number) => void;
    onReconcile: (ackSeq: number, mine: UnpackedKartState) => void;
  }): void {
    this.disconnect();
    this.onWelcomeCb = opts.onWelcome;
    this.onRoomStateCb = opts.onRoomState;
    this.onSnapshotMetaCb = opts.onSnapshotMeta;
    this.onReconcileCb = opts.onReconcile;

    const ws = new WebSocket(opts.url);
    this.ws = ws;

    ws.onopen = () => {
      const savedToken =
        opts.roomId && typeof sessionStorage !== 'undefined'
          ? (sessionStorage.getItem(this.getTokenStorageKey(opts.roomId.toUpperCase())) ?? undefined)
          : undefined;
      const joinMsg: ClientToServerMsg = {
        type: 'join',
        protocolVersion: PROTOCOL_VERSION,
        physicsVersion: PHYSICS_VERSION,
        roomId: opts.roomId,
        trackId: opts.trackId,
        name: opts.name,
        kartId: opts.kartId,
        sessionToken: savedToken,
        lobbyMode: opts.lobbyMode ?? false,
        netemRttMs: opts.netemRttMs ?? 0,
        netemLossPct: opts.netemLossPct ?? 0,
      };
      ws.send(JSON.stringify(joinMsg));

      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping', clientTimeMs: performance.now() }));
        }
      }, 1000);
    };

    ws.onmessage = (ev) => {
      let msg: ServerToClientMsg;
      try {
        msg = JSON.parse(String(ev.data)) as ServerToClientMsg;
      } catch {
        return;
      }

      if (msg.type === 'error') {
        this.stats.lastError = `${msg.code}: ${msg.message}`;
        return;
      }

      if (msg.type === 'welcome') {
        this.welcome = msg;
        this.stats.connected = true;
        this.stats.roomId = msg.roomId;
        this.stats.playerId = msg.playerId;
        this.stats.lastError = null;
        if (typeof sessionStorage !== 'undefined' && msg.sessionToken) {
          sessionStorage.setItem(this.getTokenStorageKey(msg.roomId), msg.sessionToken);
        }
        this.onWelcomeCb?.(msg);
        return;
      }

      if (msg.type === 'room_state') {
        this.roomState = msg;
        this.onRoomStateCb?.(msg);
        return;
      }

      if (msg.type === 'pong') {
        const rtt = performance.now() - msg.clientTimeMs;
        this.stats.rttMs = Math.round(rtt);
        return;
      }

      if (msg.type === 'snapshot' && this.welcome) {
        this.onSnapshotMetaCb?.(msg.phase, msg.countdownSec);
        const unpacked = msg.karts.map(unpackKartState);
        const myId = this.welcome.playerId;
        const mine = unpacked.find((k) => k.id === myId);
        if (mine) {
          this.onReconcileCb?.(msg.ackSeqs[myId] ?? 0, mine);
        }
        this.interpolator.pushSnapshot(performance.now(), msg.serverTimeMs, unpacked, myId);
        this.stats.remoteCount = Math.max(0, unpacked.length - (mine ? 1 : 0));
      }
    };

    ws.onclose = () => {
      this.stats.connected = false;
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    };

    ws.onerror = () => {
      this.stats.lastError = 'WebSocket connection failed';
    };
  }

  public sendLobbyUpdate(update: {
    ready?: boolean;
    kartId?: KartClassId;
    name?: string;
    settings?: Partial<RoomSettings>;
  }): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'lobby_update', ...update }));
  }

  public sendStartRace(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'start_race' }));
  }

  public sendRematch(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'rematch' }));
  }

  public sendInput(seq: number, input: KartInput): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const redundant = this.recentInputs.slice(-2);
    const msg: ClientToServerMsg = {
      type: 'input',
      seq,
      throttle: input.throttle,
      brake: input.brake,
      steer: input.steer,
      shiftUp: input.shiftUp,
      shiftDown: input.shiftDown,
      nitro: Boolean(input.nitro),
      redundant,
    };
    this.recentInputs.push({ seq, ...input });
    if (this.recentInputs.length > 4) this.recentInputs.shift();
    this.ws.send(JSON.stringify(msg));
  }

  public sampleRemotes(): InterpolatedRemoteKart[] {
    return this.interpolator.sampleAll(performance.now());
  }

  public disconnect(): void {
    this.recentInputs = [];
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.welcome = null;
    this.roomState = null;
    this.stats.connected = false;
    this.stats.remoteCount = 0;
  }
}
