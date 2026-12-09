import Peer, { type DataConnection } from 'peerjs';
import {
  PHYSICS_VERSION,
  PROTOCOL_VERSION,
  RemoteKartInterpolator,
  packKartState,
  unpackKartState,
  type ClientToServerMsg,
  type InterpolatedRemoteKart,
  type KartClassId,
  type KartInput,
  type KartSnapshotState,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type ServerToClientMsg,
  type ServerWelcomeMsg,
  type UnpackedKartState,
} from '@apex/shared';
import {
  HostRoomEngine,
  getPeerIceConfig,
  roomBroadcastChannelName,
  roomPeerId,
  type RoomTransportKind,
} from './hostRoom.js';
import { MQTT_RELAY_BROKERS, WssMqttClient, roomRelayTopics } from './wssRelay.js';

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
  private bc: BroadcastChannel | null = null;
  private relayClients: WssMqttClient[] = [];
  private activeRelayClient: WssMqttClient | null = null;
  private activeRelayC2HTopic = '';
  private guestUid = '';
  private activeTransport: RoomTransportKind | 'ws' | null = null;
  private hostRoom: HostRoomEngine | null = null;
  private pingTimer: number | null = null;
  private connectTimers: number[] = [];
  private connectSeq = 0;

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
    const attempt = ++this.connectSeq;
    this.stats.lastError = null;
    this.onWelcomeCb = opts.onWelcome;
    this.onRoomStateCb = opts.onRoomState;
    this.onSnapshotMetaCb = opts.onSnapshotMeta;
    this.onReconcileCb = opts.onReconcile;
    this.onErrorCb = opts.onError;

    const cleanRoomId = opts.roomId.trim().toUpperCase();
    const uid = `g_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    this.guestUid = uid;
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
      clientUid: uid,
      sessionToken: savedToken,
      lobbyMode: opts.lobbyMode ?? false,
      netemRttMs: opts.netemRttMs ?? 0,
      netemLossPct: opts.netemLossPct ?? 0,
    };

    if (opts.url) {
      this.activeTransport = 'ws';
      this.connectWebSocket(opts.url, joinMsg);
      return;
    }

    if (joinMsg.intent === 'create') {
      void this.connectAsP2pHost(joinMsg, attempt);
    } else {
      this.connectAsHybridGuest(joinMsg, attempt);
    }
  }

  private async connectAsP2pHost(
    joinMsg: ClientToServerMsg & { type: 'join' },
    attempt: number
  ): Promise<void> {
    const room = new HostRoomEngine(joinMsg.roomId || 'GP0001', joinMsg.initialSettings);
    this.hostRoom = room;
    try {
      await room.start(joinMsg, (msg) => {
        if (attempt === this.connectSeq) {
          this.handleServerMessage(msg);
        }
      });
    } catch (err) {
      if (attempt !== this.connectSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.reportError(msg);
      this.hostRoom?.dispose();
      this.hostRoom = null;
    }
  }

  private startGuestPingLoop(attempt: number): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
    }
    this.pingTimer = window.setInterval(() => {
      if (attempt !== this.connectSeq) return;
      this.sendControlMsg({ type: 'ping', clientTimeMs: performance.now() });
    }, 1000);
  }

  private connectAsHybridGuest(
    joinMsg: ClientToServerMsg & { type: 'join' },
    attempt: number
  ): void {
    const cleanRoomId = (joinMsg.roomId || '').trim().toUpperCase();
    const uid = joinMsg.clientUid || this.guestUid;
    let gotWelcome = false;
    let peerUnavailable = false;
    const isCurrent = () => attempt === this.connectSeq;

    const clearTimeoutGuard = (tid: number) => {
      window.clearTimeout(tid);
    };

    const overallTimeout = window.setTimeout(() => {
      if (!isCurrent() || gotWelcome) return;
      if (peerUnavailable) {
        this.reportError(
          `Room "${cleanRoomId}" not found. Make sure the Host created the room and kept that tab open.`
        );
      } else {
        this.reportError(
          `Could not reach Room "${cleanRoomId}". Make sure the host created the room and kept the tab open.`
        );
      }
      this.disconnect();
    }, 9500);
    this.connectTimers.push(overallTimeout);

    const stopRelayClients = (except?: WssMqttClient | null) => {
      for (const rc of this.relayClients) {
        if (rc !== except) rc.close();
      }
      this.relayClients = except ? [except] : [];
    };

    const stopWebRtc = () => {
      try {
        this.peerConn?.close();
      } catch {
        // ignore
      }
      this.peerConn = null;
      try {
        this.peer?.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    };

    const acceptGuestMessage = (
      transport: RoomTransportKind,
      msg: ServerToClientMsg,
      relayClient?: WssMqttClient,
      c2hTopic?: string
    ) => {
      if (!isCurrent()) return;

      if (msg.type === 'error') {
        if (!gotWelcome || this.activeTransport === transport) {
          clearTimeoutGuard(overallTimeout);
          this.handleServerMessage(msg);
        }
        return;
      }

      if (msg.type === 'welcome') {
        gotWelcome = true;
        clearTimeoutGuard(overallTimeout);

        const prevTransport = this.activeTransport;
        // Priority: BroadcastChannel ('bc') > Direct WebRTC ('webrtc') > WSS Relay ('relay')
        if (!prevTransport) {
          this.activeTransport = transport;
          if (transport === 'bc') {
            stopWebRtc();
            stopRelayClients(null);
          } else if (transport === 'webrtc') {
            stopRelayClients(null);
          } else if (transport === 'relay' && relayClient && c2hTopic) {
            this.activeRelayClient = relayClient;
            this.activeRelayC2HTopic = c2hTopic;
            stopRelayClients(relayClient);
          }
          this.startGuestPingLoop(attempt);
          this.handleServerMessage(msg);
          return;
        }

        if (transport === 'webrtc' && prevTransport === 'relay') {
          // Seamless upgrade from WSS Relay -> low-latency WebRTC DataChannel
          this.activeTransport = 'webrtc';
          this.activeRelayClient = null;
          this.activeRelayC2HTopic = '';
          stopRelayClients(null);
          if (
            this.welcome &&
            this.welcome.playerId === msg.playerId &&
            this.welcome.roomId === msg.roomId &&
            (this.welcome.phase === msg.phase || (this.welcome.phase === 'racing' && msg.phase === 'racing'))
          ) {
            this.welcome = msg;
            return;
          }
        }
      }

      if (this.activeTransport === transport) {
        if (transport === 'relay' && relayClient && this.activeRelayClient && relayClient !== this.activeRelayClient) {
          return;
        }
        this.handleServerMessage(msg);
      }
    };

    // Tier 1: Same-Browser BroadcastChannel (< 5 ms instant connection across tabs)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const bc = new BroadcastChannel(roomBroadcastChannelName(cleanRoomId));
        this.bc = bc;
        bc.onmessage = (ev) => {
          const env = ev.data as { targetUid?: string; msg?: ServerToClientMsg } | null;
          if (!env || env.targetUid !== uid || !env.msg) return;
          acceptGuestMessage('bc', env.msg);
        };
        bc.postMessage({ clientUid: uid, msg: joinMsg });
        const bcRetry = window.setTimeout(() => {
          if (isCurrent() && !gotWelcome && this.bc === bc) {
            try {
              bc.postMessage({ clientUid: uid, msg: joinMsg });
            } catch {
              // ignore
            }
          }
        }, 220);
        this.connectTimers.push(bcRetry);
      } catch {
        // ignore if BroadcastChannel unavailable
      }
    }

    // Tier 2: Direct WebRTC P2P via PeerJS
    try {
      const peer = new Peer({
        debug: 0,
        config: getPeerIceConfig(),
      });
      this.peer = peer;

      peer.on('open', () => {
        if (!isCurrent() || this.activeTransport === 'bc') return;
        const targetId = roomPeerId(cleanRoomId);
        const conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
        this.peerConn = conn;

        conn.on('open', () => {
          if (!isCurrent() || this.activeTransport === 'bc') {
            conn.close();
            return;
          }
          conn.send({
            ...joinMsg,
            sessionToken: this.welcome?.sessionToken ?? joinMsg.sessionToken,
          });
        });

        conn.on('data', (raw) => {
          if (!isCurrent()) return;
          let msg: ServerToClientMsg;
          try {
            msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ServerToClientMsg;
          } catch {
            return;
          }
          acceptGuestMessage('webrtc', msg);
        });

        conn.on('close', () => {
          if (isCurrent() && this.activeTransport === 'webrtc') {
            this.stats.connected = false;
            this.reportError('Disconnected from room host.');
          }
        });
      });

      peer.on('error', (err) => {
        if (!isCurrent()) return;
        const eType = (err as { type?: string })?.type;
        if (eType === 'peer-unavailable') {
          peerUnavailable = true;
          // Retry WebRTC once 2.2s later in case Host finished signaling slightly after Guest
          const rtcRetry = window.setTimeout(() => {
            if (!isCurrent() || peer.destroyed || this.activeTransport === 'bc' || this.activeTransport === 'webrtc') {
              return;
            }
            const targetId = roomPeerId(cleanRoomId);
            const conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
            this.peerConn = conn;
            conn.on('open', () => {
              if (!isCurrent() || this.activeTransport === 'bc') {
                conn.close();
                return;
              }
              conn.send({
                ...joinMsg,
                sessionToken: this.welcome?.sessionToken ?? joinMsg.sessionToken,
              });
            });
            conn.on('data', (raw) => {
              if (!isCurrent()) return;
              try {
                acceptGuestMessage('webrtc', (typeof raw === 'string' ? JSON.parse(raw) : raw) as ServerToClientMsg);
              } catch {
                // ignore
              }
            });
          }, 2200);
          this.connectTimers.push(rtcRetry);
        }
      });
    } catch {
      // ignore; BroadcastChannel and Relay still race
    }

    // Tier 3: Universal WSS MQTT Relay (bypasses strict Symmetric NAT / 4G/5G CGNAT / UDP firewalls)
    const topics = roomRelayTopics(cleanRoomId);
    const launchRelayBroker = (brokerUrl: string) => {
      if (!isCurrent() || this.activeTransport === 'bc' || this.activeTransport === 'webrtc') return;
      const rc = new WssMqttClient(
        brokerUrl,
        `ak_g_${cleanRoomId}_${Math.random().toString(36).slice(2, 8)}`
      );
      rc.subscribe(topics.h2c(uid));
      rc.subscribe(topics.bcast);
      rc.onReady(() => {
        if (!isCurrent() || gotWelcome) return;
        rc.publish(topics.c2h(uid), joinMsg);
      });
      rc.onMessage((_topic, payloadStr) => {
        if (!isCurrent()) return;
        let msg: ServerToClientMsg;
        try {
          msg = JSON.parse(payloadStr) as ServerToClientMsg;
        } catch {
          return;
        }
        acceptGuestMessage('relay', msg, rc, topics.c2h(uid));
      });
      rc.connect();
      this.relayClients.push(rc);
    };

    const relayTimer1 = window.setTimeout(() => {
      launchRelayBroker(MQTT_RELAY_BROKERS[0]);
    }, 90);
    const relayTimer2 = window.setTimeout(() => {
      if (!gotWelcome) {
        launchRelayBroker(MQTT_RELAY_BROKERS[1]);
      }
    }, 1500);
    const relayRetryTimer = window.setTimeout(() => {
      if (!gotWelcome && isCurrent()) {
        for (const rc of this.relayClients) {
          if (rc.isConnected()) {
            rc.publish(topics.c2h(uid), joinMsg);
          }
        }
      }
    }, 3200);
    this.connectTimers.push(relayTimer1, relayTimer2, relayRetryTimer);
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
      if (mine && !this.welcome.authoritativeLocal) {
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
    if (this.activeTransport === 'bc' && this.bc) {
      try {
        this.bc.postMessage({ clientUid: this.guestUid, msg });
      } catch {
        // ignore
      }
      return;
    }
    if (this.activeTransport === 'webrtc' && this.peerConn && this.peerConn.open) {
      this.peerConn.send(msg);
      return;
    }
    if (this.activeTransport === 'relay' && this.activeRelayClient && this.activeRelayC2HTopic) {
      this.activeRelayClient.publish(this.activeRelayC2HTopic, msg);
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

  public sendClientState(
    seq: number,
    snap: KartSnapshotState,
    progress: {
      lapNumber: number;
      progressFrac: number;
      hasStartedLap: boolean;
      finished: boolean;
      bestLapMs: number | null;
    }
  ): void {
    if (!this.welcome) return;
    const packed = packKartState(this.welcome.playerId, this.welcome.kartId, snap);
    this.sendControlMsg({
      type: 'client_state',
      seq,
      state: packed,
      lapNumber: progress.lapNumber,
      progressFrac: progress.progressFrac,
      hasStartedLap: progress.hasStartedLap,
      finished: progress.finished,
      bestLapMs: progress.bestLapMs,
    });
  }

  public sampleRemotes(): InterpolatedRemoteKart[] {
    return this.interpolator.sampleAll(performance.now());
  }

  public disconnect(): void {
    this.connectSeq += 1;
    this.recentInputs = [];
    for (const t of this.connectTimers) {
      window.clearTimeout(t);
    }
    this.connectTimers = [];
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.bc) {
      try {
        this.bc.postMessage({ clientUid: this.guestUid, leave: true });
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }
    if (this.activeRelayClient && this.activeRelayC2HTopic) {
      this.activeRelayClient.publish(this.activeRelayC2HTopic, { leave: true });
    }
    for (const rc of this.relayClients) {
      rc.close();
    }
    this.relayClients = [];
    this.activeRelayClient = null;
    this.activeRelayC2HTopic = '';
    this.activeTransport = null;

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
