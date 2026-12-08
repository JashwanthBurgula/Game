import type { KartClassId } from '../karts/configs.js';
import { clamp, lerp, type Quat, type Vec3 } from '../math/types.js';
import type { UnpackedKartState } from './protocol.js';

export const REMOTE_INTERP_DELAY_MS = 100;
export const REMOTE_MAX_EXTRAP_MS = 150;

interface RemoteSnapshotEntry {
  serverTimeMs: number;
  state: UnpackedKartState;
}

export interface InterpolatedRemoteKart {
  id: string;
  kartId: KartClassId;
  pos: Vec3;
  rot: Quat;
  steerAngleRad: number;
  speedMps: number;
  rpm: number;
  gear: number;
}

function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cosHalfTheta = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cosHalfTheta < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    cosHalfTheta = -cosHalfTheta;
  }
  if (cosHalfTheta >= 0.9995) {
    const x = lerp(a.x, bx, t);
    const y = lerp(a.y, by, t);
    const z = lerp(a.z, bz, t);
    const w = lerp(a.w, bw, t);
    const len = Math.hypot(x, y, z, w) || 1;
    return { x: x / len, y: y / len, z: z / len, w: w / len };
  }
  const halfTheta = Math.acos(clamp(cosHalfTheta, -1, 1));
  const sinHalfTheta = Math.sqrt(1 - cosHalfTheta * cosHalfTheta);
  const ratioA = Math.sin((1 - t) * halfTheta) / sinHalfTheta;
  const ratioB = Math.sin(t * halfTheta) / sinHalfTheta;
  return {
    x: a.x * ratioA + bx * ratioB,
    y: a.y * ratioA + by * ratioB,
    z: a.z * ratioA + bz * ratioB,
    w: a.w * ratioA + bw * ratioB,
  };
}

export class RemoteKartInterpolator {
  private readonly buffers = new Map<string, RemoteSnapshotEntry[]>();
  private clockOffsetMs: number | null = null;

  public clear(): void {
    this.buffers.clear();
    this.clockOffsetMs = null;
  }

  public pushSnapshot(
    localNowMs: number,
    serverTimeMs: number,
    karts: UnpackedKartState[],
    excludeId?: string
  ): void {
    // Smooth server-to-local clock offset estimation
    const sampleOffset = localNowMs - serverTimeMs;
    if (this.clockOffsetMs === null) {
      this.clockOffsetMs = sampleOffset;
    } else {
      this.clockOffsetMs = lerp(this.clockOffsetMs, sampleOffset, 0.08);
    }

    const activeIds = new Set<string>();
    for (const state of karts) {
      if (state.id === excludeId) continue;
      activeIds.add(state.id);
      let buf = this.buffers.get(state.id);
      if (!buf) {
        buf = [];
        this.buffers.set(state.id, buf);
      }
      const last = buf[buf.length - 1];
      if (!last || serverTimeMs > last.serverTimeMs) {
        buf.push({ serverTimeMs, state });
        if (buf.length > 32) buf.shift();
      }
    }

    for (const id of this.buffers.keys()) {
      if (!activeIds.has(id)) {
        this.buffers.delete(id);
      }
    }
  }

  public sampleAll(localNowMs: number): InterpolatedRemoteKart[] {
    if (this.clockOffsetMs === null) return [];
    const renderServerTimeMs = localNowMs - this.clockOffsetMs - REMOTE_INTERP_DELAY_MS;
    const result: InterpolatedRemoteKart[] = [];

    for (const [, buf] of this.buffers) {
      if (buf.length === 0) continue;

      if (buf.length === 1 || renderServerTimeMs <= buf[0]!.serverTimeMs) {
        const s = buf[0]!.state;
        result.push({
          id: s.id,
          kartId: s.kartId,
          pos: { ...s.pos },
          rot: { ...s.rot },
          steerAngleRad: s.steerAngleRad,
          speedMps: Math.hypot(s.linvel.x, s.linvel.y, s.linvel.z),
          rpm: s.rpm,
          gear: s.gear,
        });
        continue;
      }

      const newest = buf[buf.length - 1]!;
      if (renderServerTimeMs >= newest.serverTimeMs) {
        // Short velocity extrapolation capped at 150 ms on packet loss
        const extrapS = clamp((renderServerTimeMs - newest.serverTimeMs) / 1000, 0, REMOTE_MAX_EXTRAP_MS / 1000);
        const s = newest.state;
        result.push({
          id: s.id,
          kartId: s.kartId,
          pos: {
            x: s.pos.x + s.linvel.x * extrapS,
            y: s.pos.y + s.linvel.y * extrapS,
            z: s.pos.z + s.linvel.z * extrapS,
          },
          rot: { ...s.rot },
          steerAngleRad: s.steerAngleRad,
          speedMps: Math.hypot(s.linvel.x, s.linvel.y, s.linvel.z),
          rpm: s.rpm,
          gear: s.gear,
        });
        continue;
      }

      // Find bracket [a, b] containing renderServerTimeMs
      for (let i = 1; i < buf.length; i++) {
        const a = buf[i - 1]!;
        const b = buf[i]!;
        if (renderServerTimeMs <= b.serverTimeMs) {
          const span = Math.max(1, b.serverTimeMs - a.serverTimeMs);
          const t = clamp((renderServerTimeMs - a.serverTimeMs) / span, 0, 1);
          const sa = a.state;
          const sb = b.state;
          const speedA = Math.hypot(sa.linvel.x, sa.linvel.y, sa.linvel.z);
          const speedB = Math.hypot(sb.linvel.x, sb.linvel.y, sb.linvel.z);
          result.push({
            id: sb.id,
            kartId: sb.kartId,
            pos: {
              x: lerp(sa.pos.x, sb.pos.x, t),
              y: lerp(sa.pos.y, sb.pos.y, t),
              z: lerp(sa.pos.z, sb.pos.z, t),
            },
            rot: slerpQuat(sa.rot, sb.rot, t),
            steerAngleRad: lerp(sa.steerAngleRad, sb.steerAngleRad, t),
            speedMps: lerp(speedA, speedB, t),
            rpm: lerp(sa.rpm, sb.rpm, t),
            gear: sb.gear,
          });
          break;
        }
      }
    }

    return result;
  }
}
