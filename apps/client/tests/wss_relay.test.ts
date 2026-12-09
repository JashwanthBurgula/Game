import { describe, expect, it } from 'vitest';
import {
  MqttPacketReader,
  encodeMqttConnect,
  encodeMqttPublish,
  encodeMqttSubscribe,
  roomRelayTopics,
} from '../src/net/wssRelay.js';

describe('MQTT over WSS relay framing', () => {
  it('encodes CONNECT and SUBSCRIBE packets with valid MQTT 3.1.1 headers', () => {
    const conn = encodeMqttConnect('ak_test_1', 30);
    expect(conn[0]).toBe(0x10);
    expect(String.fromCharCode(...conn.slice(4, 8))).toBe('MQTT');

    const sub = encodeMqttSubscribe(42, 'apexkart/v2/rm/AB12CD/c2h/+');
    expect(sub[0]).toBe(0x82);
  });

  it('decodes fragmented multi-byte PUBLISH payloads cleanly across chunks', () => {
    const reader = new MqttPacketReader();
    const bigPayload = JSON.stringify({
      type: 'snapshot',
      serverTick: 120,
      karts: Array.from({ length: 5 }, (_, i) => ({
        id: `p${i + 1}`,
        px: 12345 + i * 100,
        py: 500,
        pz: -8800,
      })),
    });
    const topic = roomRelayTopics('axbhh8').bcast;
    const pkt = encodeMqttPublish(topic, bigPayload);

    // Split across 3 tiny chunks mid-varint and mid-JSON
    const out1 = reader.push(pkt.subarray(0, 2));
    const out2 = reader.push(pkt.subarray(2, 19));
    const out3 = reader.push(pkt.subarray(19));

    expect(out1).toHaveLength(0);
    expect(out2).toHaveLength(0);
    expect(out3).toHaveLength(1);
    expect(out3[0]!.type).toBe(3);
    expect(out3[0]!.topic).toBe(topic);
    expect(JSON.parse(out3[0]!.payload!)).toEqual(JSON.parse(bigPayload));
  });
});
