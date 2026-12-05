import type { KartClassId } from '../karts/configs.js';
import { clamp, lerp, type Quat, type Vec3 } from '../math/types.js';
import { PHYSICS_VERSION } from '../physics/vehicle.js';

export const GHOST_SAMPLE_HZ = 20;
export const GHOST_SAMPLE_INTERVAL_MS = 1000 / GHOST_SAMPLE_HZ;

export interface GhostFrame {
  tMs: number;
  pos: [number, number, number];
  rot: [number, number, number, number];
  steerRad: number;
  speedMps: number;
}

export interface GhostRecording {
  physicsVersion: string;
  trackId: string;
  kartId: KartClassId;
  lapTimeMs: number;
  frames: GhostFrame[];
}

export class GhostRecorder {
  private frames: GhostFrame[] = [];
  private lastSampleMs = -1000;

  public startNewLap(): void {
    this.frames = [];
    this.lastSampleMs = -1000;
  }

  public sample(
    lapElapsedMs: number,
    pos: Vec3,
    rot: Quat,
    steerRad: number,
    speedMps: number
  ): void {
    if (lapElapsedMs - this.lastSampleMs < GHOST_SAMPLE_INTERVAL_MS && this.frames.length > 0) {
      return;
    }
    this.lastSampleMs = lapElapsedMs;
    this.frames.push({
      tMs: Math.round(lapElapsedMs),
      pos: [Number(pos.x.toFixed(3)), Number(pos.y.toFixed(3)), Number(pos.z.toFixed(3))],
      rot: [
        Number(rot.x.toFixed(4)),
        Number(rot.y.toFixed(4)),
        Number(rot.z.toFixed(4)),
        Number(rot.w.toFixed(4)),
      ],
      steerRad: Number(steerRad.toFixed(3)),
      speedMps: Number(speedMps.toFixed(2)),
    });
  }

  public finalize(trackId: string, kartId: KartClassId, lapTimeMs: number): GhostRecording | null {
    if (this.frames.length < 10) return null;
    return {
      physicsVersion: PHYSICS_VERSION,
      trackId,
      kartId,
      lapTimeMs: Math.round(lapTimeMs),
      frames: this.frames,
    };
  }
}

export class GhostPlayer {
  private recording: GhostRecording | null = null;

  public setRecording(rec: GhostRecording | null): void {
    this.recording = rec;
  }

  public getRecording(): GhostRecording | null {
    return this.recording;
  }

  public sampleAt(lapElapsedMs: number): {
    pos: Vec3;
    rot: Quat;
    steerRad: number;
    speedMps: number;
    kartId: KartClassId;
  } | null {
    const rec = this.recording;
    if (!rec || rec.frames.length < 2) return null;

    const frames = rec.frames;
    const tClamped = clamp(lapElapsedMs, frames[0]!.tMs, frames[frames.length - 1]!.tMs);

    // Binary search bracket
    let lo = 0;
    let hi = frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid]!.tMs <= tClamped) lo = mid;
      else hi = mid;
    }

    const a = frames[lo]!;
    const b = frames[hi]!;
    const span = Math.max(1, b.tMs - a.tMs);
    const alpha = clamp((tClamped - a.tMs) / span, 0, 1);

    // Normalized linear quat lerp (adequate for 50 ms frame spacing)
    let bx = b.rot[0];
    let by = b.rot[1];
    let bz = b.rot[2];
    let bw = b.rot[3];
    const dot = a.rot[0] * bx + a.rot[1] * by + a.rot[2] * bz + a.rot[3] * bw;
    if (dot < 0) {
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }
    const qx = lerp(a.rot[0], bx, alpha);
    const qy = lerp(a.rot[1], by, alpha);
    const qz = lerp(a.rot[2], bz, alpha);
    const qw = lerp(a.rot[3], bw, alpha);
    const qLen = Math.hypot(qx, qy, qz, qw) || 1;

    return {
      pos: {
        x: lerp(a.pos[0], b.pos[0], alpha),
        y: lerp(a.pos[1], b.pos[1], alpha),
        z: lerp(a.pos[2], b.pos[2], alpha),
      },
      rot: { x: qx / qLen, y: qy / qLen, z: qz / qLen, w: qw / qLen },
      steerRad: lerp(a.steerRad, b.steerRad, alpha),
      speedMps: lerp(a.speedMps, b.speedMps, alpha),
      kartId: rec.kartId,
    };
  }
}
