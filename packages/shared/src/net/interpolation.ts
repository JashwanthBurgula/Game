import type { KartClassId } from '../karts/configs.js';
import { clamp, lerp, type Quat, type Vec3 } from '../math/types.js';
import type { UnpackedKartState } from './protocol.js';

export const REMOTE_INTERP_DELAY_MS = 100;
export const REMOTE_MAX_EXTRAP_MS = 220;

interface RemoteSnapshotEntry {
  serverTimeMs: number;
  state: UnpackedKartState;
}

export interface InterpolatedRemoteKart {
  id: string;
  kartId: KartClassId;
  pos: Vec3;
  rot: Quat;
  linvel: Vec3;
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

function hermiteComponent(p0: number, v0: number, p1: number, v1: number, dtSec: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * p0 + h10 * dtSec * v0 + h01 * p1 + h11 * dtSec * v1;
}

export class RemoteKartInterpolator {
  private readonly buffers = new Map<string, RemoteSnapshotEntry[]>();
  private clockOffsetMs: number | null = null;
  private lastArrivalLocalMs: number | null = null;
  private lastArrivalServerMs: number | null = null;
  private jitterMs = 12;

  public clear(): void {
    this.buffers.clear();
    this.clockOffsetMs = null;
    this.lastArrivalLocalMs = null;
    this.lastArrivalServerMs = null;
    this.jitterMs = 12;
  }

  public pushSnapshot(
    localNowMs: number,
    serverTimeMs: number,
    karts: UnpackedKartState[],
    excludeId?: string
  ): void {
    const sampleOffset = localNowMs - serverTimeMs;
    if (this.clockOffsetMs === null) {
      this.clockOffsetMs = sampleOffset;
    } else {
      // Dampen sudden network spikes so render clock never jumps backwards/forwards
      const diff = clamp(sampleOffset - this.clockOffsetMs, -80, 80);
      this.clockOffsetMs += diff * 0.08;
    }

    if (this.lastArrivalLocalMs !== null && this.lastArrivalServerMs !== null) {
      const arrivalDelta = localNowMs - this.lastArrivalLocalMs;
      const serverDelta = serverTimeMs - this.lastArrivalServerMs;
      if (serverDelta > 5 && serverDelta < 500) {
        const transitJitter = Math.abs(arrivalDelta - serverDelta);
        this.jitterMs = lerp(this.jitterMs, clamp(transitJitter, 0, 120), 0.15);
      }
    }
    this.lastArrivalLocalMs = localNowMs;
    this.lastArrivalServerMs = serverTimeMs;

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
    const interpDelayMs = clamp(65 + this.jitterMs * 1.4, 70, 175);
    const renderServerTimeMs = localNowMs - this.clockOffsetMs - interpDelayMs;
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
          linvel: { ...s.linvel },
          steerAngleRad: s.steerAngleRad,
          speedMps: Math.hypot(s.linvel.x, s.linvel.y, s.linvel.z),
          rpm: s.rpm,
          gear: s.gear,
        });
        continue;
      }

      const newest = buf[buf.length - 1]!;
      if (renderServerTimeMs >= newest.serverTimeMs) {
        // Smooth velocity-damped extrapolation capped at 220 ms on jitter/loss
        const rawExtrapS = (renderServerTimeMs - newest.serverTimeMs) / 1000;
        const maxS = REMOTE_MAX_EXTRAP_MS / 1000;
        const clampedS = clamp(rawExtrapS, 0, maxS);
        // Gentle velocity attenuation beyond 110ms so karts don't overshoot corners
        const effectiveS = clampedS <= 0.11 ? clampedS : 0.11 + (clampedS - 0.11) * 0.55;
        const s = newest.state;
        result.push({
          id: s.id,
          kartId: s.kartId,
          pos: {
            x: s.pos.x + s.linvel.x * effectiveS,
            y: s.pos.y + s.linvel.y * effectiveS,
            z: s.pos.z + s.linvel.z * effectiveS,
          },
          rot: { ...s.rot },
          linvel: { ...s.linvel },
          steerAngleRad: s.steerAngleRad,
          speedMps: Math.hypot(s.linvel.x, s.linvel.y, s.linvel.z),
          rpm: s.rpm,
          gear: s.gear,
        });
        continue;
      }

      for (let i = 1; i < buf.length; i++) {
        const a = buf[i - 1]!;
        const b = buf[i]!;
        if (renderServerTimeMs <= b.serverTimeMs) {
          const spanMs = Math.max(1, b.serverTimeMs - a.serverTimeMs);
          const spanSec = spanMs / 1000;
          const t = clamp((renderServerTimeMs - a.serverTimeMs) / spanMs, 0, 1);
          const sa = a.state;
          const sb = b.state;
          const speedA = Math.hypot(sa.linvel.x, sa.linvel.y, sa.linvel.z);
          const speedB = Math.hypot(sb.linvel.x, sb.linvel.y, sb.linvel.z);
          const distJump = Math.hypot(sb.pos.x - sa.pos.x, sb.pos.y - sa.pos.y, sb.pos.z - sa.pos.z);
          // Use Hermite spline when points are continuous (< 6m apart in a snapshot span)
          const useHermite = spanSec <= 0.35 && distJump < 12;
          const pos: Vec3 = useHermite
            ? {
                x: hermiteComponent(sa.pos.x, sa.linvel.x, sb.pos.x, sb.linvel.x, spanSec, t),
                y: lerp(sa.pos.y, sb.pos.y, t),
                z: hermiteComponent(sa.pos.z, sa.linvel.z, sb.pos.z, sb.linvel.z, spanSec, t),
              }
            : {
                x: lerp(sa.pos.x, sb.pos.x, t),
                y: lerp(sa.pos.y, sb.pos.y, t),
                z: lerp(sa.pos.z, sb.pos.z, t),
              };
          result.push({
            id: sb.id,
            kartId: sb.kartId,
            pos,
            rot: slerpQuat(sa.rot, sb.rot, t),
            linvel: {
              x: lerp(sa.linvel.x, sb.linvel.x, t),
              y: lerp(sa.linvel.y, sb.linvel.y, t),
              z: lerp(sa.linvel.z, sb.linvel.z, t),
            },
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
