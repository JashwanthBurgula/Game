import Peer, { type DataConnection } from 'peerjs';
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
import { HostRoomEngine, getPeerIceConfig, roomPeerId } from './hostRoom.js';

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
  private peer: Peer | null = null;
  private peerConn: DataConnection | null = null;
  private hostRoom: HostRoomEngine | null = null;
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
  private onErrorCb?: (errMsg: string) => void;
  private recentInputs: Array<{ seq: number } & KartInput> = [];

  private getTokenStorageKey(roomId: string): string {
    return `apex_kart_session_${roomId}`;
  }

  public connect(opts: {
    url?: string;
    intent?: 'create' | 'join';
    roomId: string;
    trackId: RoomTrackId;
    initialSettings?: Partial<RoomSettings>;
    name: string;
    kartId: KartClassId;
    lobbyMode?: boolean;
    netemRttMs?: number;
    netemLossPct?: number;
    onWelcome: (w: ServerWelcomeMsg) => void;
    onRoomState?: (r: ServerRoomStateMsg) => void;
    onSnapshotMeta?: (phase: 'lobby' | 'countdown' | 'racing' | 'results', countdownSec: number) => void;
    onReconcile: (ackSeq: number, mine: UnpackedKartState) => void;
    onError?: (errMsg: string) => void;
  }): void {
    this.disconnect();
    this.stats.lastError = null;
    this.onWelcomeCb = opts.onWelcome;
    this.onRoomStateCb = opts.onRoomState;
    this.onSnapshotMetaCb = opts.onSnapshotMeta;
    this.onReconcileCb = opts.onReconcile;
    this.onErrorCb = opts.onError;

    const cleanRoomId = opts.roomId.trim().toUpperCase();
    const savedToken =
      cleanRoomId && typeof sessionStorage !== 'undefined'
        ? (sessionStorage.getItem(this.getTokenStorageKey(cleanRoomId)) ?? undefined)
        : undefined;

    const joinMsg: ClientToServerMsg = {
      type: 'join',
      protocolVersion: PROTOCOL_VERSION,
      physicsVersion: PHYSICS_VERSION,
      intent: opts.intent ?? 'join',
      roomId: cleanRoomId,
      trackId: opts.trackId,
      initialSettings: opts.initialSettings,
      name: opts.name,
      kartId: opts.kartId,
      sessionToken: savedToken,
      lobbyMode: opts.lobbyMode ?? false,
      netemRttMs: opts.netemRttMs ?? 0,
      netemLossPct: opts.netemLossPct ?? 0,
    };

    // Use WebSocket only when an explicit dedicated WS server URL is provided
    if (opts.url) {
      this.connectWebSocket(opts.url, joinMsg);
      return;
    }

    // Default P2P WebRTC Host-Authoritative Star (works identically across internet & Vercel with zero room splitting)
    if (joinMsg.intent === 'create') {
      void this.connectAsP2pHost(joinMsg);
    } else {
      this.connectAsP2pGuest(joinMsg);
    }
  }

  private async connectAsP2pHost(joinMsg: ClientToServerMsg & { type: 'join' }): Promise<void> {
    const room = new HostRoomEngine(joinMsg.roomId || 'GP0001', joinMsg.initialSettings);
    this.hostRoom = room;
    try {
      await room.start(joinMsg, (msg) => this.handleServerMessage(msg));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.reportError(msg);
      this.hostRoom?.dispose();
      this.hostRoom = null;
    }
  }

  private connectAsP2pGuest(joinMsg: ClientToServerMsg & { type: 'join' }): void {
    const peer = new Peer({
      debug: 0,
      config: getPeerIceConfig(),
    });
    this.peer = peer;
    let opened = false;
    const timeoutId = window.setTimeout(() => {
      if (!opened) {
        this.reportError(`Could not reach Room "${joinMsg.roomId}". Make sure the host created the room and kept the tab open.`);
        this.disconnect();
      }
    }, 11000);

    peer.on('open', () => {
      const targetId = roomPeerId(joinMsg.roomId || '');
      const conn = peer.connect(targetId, { reliable: true });
      this.peerConn = conn;

      conn.on('open', () => {
        opened = true;
        window.clearTimeout(timeoutId);
        conn.send(joinMsg);
        this.pingTimer = window.setInterval(() => {
          if (conn.open) {
            conn.send({ type: 'ping', clientTimeMs: performance.now() });
          }
        }, 1000);
      });

      conn.on('data', (raw) => {
        const msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ServerToClientMsg;
        this.handleServerMessage(msg);
      });

      conn.on('close', () => {
        window.clearTimeout(timeoutId);
        this.stats.connected = false;
        this.reportError('Disconnected from room host.');
      });

      conn.on('error', (err) => {
        window.clearTimeout(timeoutId);
        this.reportError(err?.message || 'Peer connection failed.');
      });
    });

    peer.on('error', (err) => {
      window.clearTimeout(timeoutId);
      const eType = (err as { type?: string })?.type;
      if (eType === 'peer-unavailable') {
        this.reportError(`Room "${joinMsg.roomId}" not found. Ask the creator to check the Room Code.`);
      } else {
        this.reportError(err?.message || 'Unable to connect to room.');
      }
      this.stats.connected = false;
    });
  }

  private connectWebSocket(url: string, joinMsg: ClientToServerMsg): void {
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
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
      this.handleServerMessage(msg);
    };

    ws.onclose = () => {
      this.stats.connected = false;
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    };

    ws.onerror = () => {
      this.reportError('WebSocket connection failed');
    };
  }

  private reportError(msg: string): void {
    this.stats.lastError = msg;
    this.onErrorCb?.(msg);
  }

  private handleServerMessage(msg: ServerToClientMsg): void {
    if (msg.type === 'error') {
      this.reportError(`${msg.code}: ${msg.message}`);
      return;
    }

    if (msg.type === 'welcome') {
      this.welcome = msg;
      this.recentInputs = [];
      if (msg.phase === 'countdown' || msg.phase === 'lobby') {
        this.interpolator.clear();
      }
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
  }

  private sendControlMsg(msg: ClientToServerMsg): void {
    if (this.hostRoom) {
      this.hostRoom.handleHostLocalMessage(msg);
      return;
    }
    if (this.peerConn && this.peerConn.open) {
      this.peerConn.send(msg);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public sendLobbyUpdate(update: {
    ready?: boolean;
    kartId?: KartClassId;
    name?: string;
    settings?: Partial<RoomSettings>;
  }): void {
    this.sendControlMsg({ type: 'lobby_update', ...update });
  }

  public sendStartRace(): void {
    this.sendControlMsg({ type: 'start_race' });
  }

  public sendRematch(): void {
    this.sendControlMsg({ type: 'rematch' });
  }

  public sendInput(seq: number, input: KartInput): void {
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
    this.sendControlMsg(msg);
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
    if (this.peerConn) {
      this.peerConn.close();
      this.peerConn = null;
    }
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    if (this.hostRoom) {
      this.hostRoom.dispose();
      this.hostRoom = null;
    }
    this.welcome = null;
    this.roomState = null;
    this.stats.connected = false;
    this.stats.remoteCount = 0;
  }
}
