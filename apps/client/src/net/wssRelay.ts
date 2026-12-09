const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

export const MQTT_RELAY_BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
] as const;

export function roomRelayTopics(roomId: string) {
  const clean = roomId.trim().toUpperCase();
  const base = `apexkart/v2/rm/${clean}`;
  return {
    base,
    c2hWildcard: `${base}/c2h/+`,
    c2h: (clientUid: string) => `${base}/c2h/${clientUid}`,
    h2c: (clientUid: string) => `${base}/h2c/${clientUid}`,
    bcast: `${base}/bcast`,
  };
}

function encodeRemainingLength(len: number): number[] {
  const out: number[] = [];
  let x = len;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 0x80;
    out.push(encodedByte);
  } while (x > 0);
  return out;
}

function encodeUtf8String(str: string): Uint8Array {
  const bytes = utf8Enc.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

export function encodeMqttConnect(clientId: string, keepAliveSec = 30): Uint8Array {
  const proto = encodeUtf8String('MQTT');
  const cid = encodeUtf8String(clientId);
  // Variable header (10 bytes): proto(6) + level(4) + flags(CleanSession=0x02) + keepAlive(2B)
  const varHeaderLen = proto.length + 4;
  const remLen = varHeaderLen + cid.length;
  const remBytes = encodeRemainingLength(remLen);
  const pkt = new Uint8Array(1 + remBytes.length + remLen);
  let p = 0;
  pkt[p++] = 0x10; // CONNECT
  for (const b of remBytes) pkt[p++] = b;
  pkt.set(proto, p);
  p += proto.length;
  pkt[p++] = 0x04; // MQTT 3.1.1
  pkt[p++] = 0x02; // Clean session
  pkt[p++] = (keepAliveSec >> 8) & 0xff;
  pkt[p++] = keepAliveSec & 0xff;
  pkt.set(cid, p);
  return pkt;
}

export function encodeMqttSubscribe(packetId: number, topic: string): Uint8Array {
  const t = encodeUtf8String(topic);
  const remLen = 2 + t.length + 1;
  const remBytes = encodeRemainingLength(remLen);
  const pkt = new Uint8Array(1 + remBytes.length + remLen);
  let p = 0;
  pkt[p++] = 0x82; // SUBSCRIBE (flags = 0010)
  for (const b of remBytes) pkt[p++] = b;
  pkt[p++] = (packetId >> 8) & 0xff;
  pkt[p++] = packetId & 0xff;
  pkt.set(t, p);
  p += t.length;
  pkt[p] = 0x00; // QoS 0
  return pkt;
}

export function encodeMqttPublish(topic: string, payloadStr: string): Uint8Array {
  const t = encodeUtf8String(topic);
  const body = utf8Enc.encode(payloadStr);
  const remLen = t.length + body.length;
  const remBytes = encodeRemainingLength(remLen);
  const pkt = new Uint8Array(1 + remBytes.length + remLen);
  let p = 0;
  pkt[p++] = 0x30; // PUBLISH QoS 0
  for (const b of remBytes) pkt[p++] = b;
  pkt.set(t, p);
  p += t.length;
  pkt.set(body, p);
  return pkt;
}

export interface DecodedMqttPacket {
  type: number;
  topic?: string;
  payload?: string;
}

export class MqttPacketReader {
  private buf = new Uint8Array(0);

  public push(chunk: Uint8Array): DecodedMqttPacket[] {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;

    const packets: DecodedMqttPacket[] = [];
    let offset = 0;

    while (offset + 2 <= this.buf.length) {
      const headerByte = this.buf[offset]!;
      const pktType = (headerByte >> 4) & 0x0f;

      let mult = 1;
      let remLen = 0;
      let idx = offset + 1;
      let completeVarInt = false;
      while (idx < this.buf.length && idx <= offset + 4) {
        const b = this.buf[idx++]!;
        remLen += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) {
          completeVarInt = true;
          break;
        }
        mult *= 128;
      }

      if (!completeVarInt) break;
      const totalLen = idx - offset + remLen;
      if (offset + totalLen > this.buf.length) break;

      const bodyStart = idx;
      const bodyEnd = offset + totalLen;

      if (pktType === 3 && bodyStart + 2 <= bodyEnd) {
        const topicLen = (this.buf[bodyStart]! << 8) | this.buf[bodyStart + 1]!;
        const topicStart = bodyStart + 2;
        const topicEnd = Math.min(bodyEnd, topicStart + topicLen);
        const topic = utf8Dec.decode(this.buf.subarray(topicStart, topicEnd));
        const qos = (headerByte >> 1) & 0x03;
        const payloadStart = Math.min(bodyEnd, topicEnd + (qos > 0 ? 2 : 0));
        const payload = utf8Dec.decode(this.buf.subarray(payloadStart, bodyEnd));
        packets.push({ type: pktType, topic, payload });
      } else {
        packets.push({ type: pktType });
      }

      offset = bodyEnd;
    }

    if (offset > 0) {
      this.buf = this.buf.slice(offset);
    }
    return packets;
  }
}

export class WssMqttClient {
  private ws: WebSocket | null = null;
  private reader = new MqttPacketReader();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private packetSeq = 1;
  private connected = false;
  private disposed = false;
  private readonly subscriptions = new Set<string>();
  private readonly pendingPublishes: Array<{ topic: string; payload: string }> = [];
  private onMsgCb?: (topic: string, payload: string) => void;
  private onReadyCb?: () => void;

  constructor(
    public readonly brokerUrl: string,
    private readonly clientId: string
  ) {}

  public isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  public onMessage(cb: (topic: string, payload: string) => void): void {
    this.onMsgCb = cb;
  }

  public onReady(cb: () => void): void {
    this.onReadyCb = cb;
  }

  public connect(): void {
    if (this.disposed) return;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.connected = false;
    this.reader = new MqttPacketReader();

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.brokerUrl, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
    } catch {
      this.scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      ws.send(encodeMqttConnect(this.clientId, 30));
    };

    ws.onmessage = (ev) => {
      if (this.disposed || this.ws !== ws) return;
      if (!(ev.data instanceof ArrayBuffer)) return;
      const pkts = this.reader.push(new Uint8Array(ev.data));
      for (const pkt of pkts) {
        if (pkt.type === 2) {
          // CONNACK
          this.connected = true;
          for (const topic of this.subscriptions) {
            ws.send(encodeMqttSubscribe(this.nextPacketId(), topic));
          }
          while (this.pendingPublishes.length > 0 && ws.readyState === WebSocket.OPEN) {
            const p = this.pendingPublishes.shift()!;
            ws.send(encodeMqttPublish(p.topic, p.payload));
          }
          this.pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(new Uint8Array([0xc0, 0x00]));
            }
          }, 15000);
          this.onReadyCb?.();
        } else if (pkt.type === 3 && pkt.topic !== undefined && pkt.payload !== undefined) {
          this.onMsgCb?.(pkt.topic, pkt.payload);
        }
      }
    };

    ws.onclose = () => {
      this.connected = false;
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (!this.disposed) {
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private nextPacketId(): number {
    this.packetSeq = (this.packetSeq % 65000) + 1;
    return this.packetSeq;
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) this.openSocket();
    }, 1500);
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  public subscribe(topic: string): void {
    if (this.subscriptions.has(topic)) return;
    this.subscriptions.add(topic);
    if (this.isConnected() && this.ws) {
      this.ws.send(encodeMqttSubscribe(this.nextPacketId(), topic));
    }
  }

  public publish(topic: string, data: unknown): boolean {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    if (this.isConnected() && this.ws) {
      this.ws.send(encodeMqttPublish(topic, payload));
      return true;
    }
    if (this.pendingPublishes.length < 16) {
      this.pendingPublishes.push({ topic, payload });
    }
    return false;
  }

  public close(): void {
    this.disposed = true;
    this.connected = false;
    this.clearTimers();
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(new Uint8Array([0xe0, 0x00])); // DISCONNECT
      }
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }
}
