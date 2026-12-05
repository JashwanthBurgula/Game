import { KART_CONFIGS, type KartClassId } from '../karts/configs.js';
import { add3, clamp, dot3, rotateVecByQuat, scale3, sub3, type Quat, type Vec3 } from '../math/types.js';
import type { KartInput, KartTelemetry } from '../physics/vehicle.js';
import type { CompiledTrack } from '../tracks/spline.js';

export type AiDifficulty = 'easy' | 'medium' | 'hard' | 'pro';

const DIFFICULTY_SCALARS: Record<AiDifficulty, { pace: number; brakeMargin: number; aggro: number }> = {
  easy: { pace: 0.78, brakeMargin: 0.85, aggro: 0.35 },
  medium: { pace: 0.88, brakeMargin: 0.92, aggro: 0.55 },
  hard: { pace: 0.95, brakeMargin: 0.96, aggro: 0.75 },
  pro: { pace: 1.0, brakeMargin: 1.0, aggro: 0.9 },
};

export interface AiKartPerception {
  id: string;
  pos: Vec3;
  rot: Quat;
  telemetry: KartTelemetry;
  kartId: KartClassId;
}

export class AiKartDriver {
  private prevShiftUp = false;
  private prevShiftDown = false;
  private laneBiasM = 0;

  constructor(
    public readonly difficulty: AiDifficulty = 'hard',
    seedOffset = 0
  ) {
    this.laneBiasM = ((seedOffset % 3) - 1) * 0.4;
  }

  public computeInput(
    self: AiKartPerception,
    others: ReadonlyArray<AiKartPerception>,
    track: CompiledTrack
  ): KartInput {
    const cfg = KART_CONFIGS[self.kartId];
    const diff = DIFFICULTY_SCALARS[this.difficulty];
    const proj = track.projectPoint(self.pos.x, self.pos.z, self.pos.y);

    const speedMps = self.telemetry.speedMps;
    const offTrack = Math.abs(proj.lateralOffsetM) > proj.widthM * 0.5 - 0.5;
    const lookAheadM = offTrack ? 8.5 : clamp(7.5 + speedMps * 0.42, 7.5, 20);
    const targetSample = track.sampleAtS(proj.sMeters + lookAheadM);

    // Gentle lateral avoidance + longitudinal closing-speed awareness against nearby karts ahead
    let avoidOffsetM = 0;
    let carAheadSlow = false;
    const fwd = rotateVecByQuat({ x: 0, y: 0, z: -1 }, self.rot);
    const right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, self.rot);

    for (const o of others) {
      if (o.id === self.id) continue;
      const delta = sub3(o.pos, self.pos);
      const fwdDist = dot3(delta, fwd);
      const latDist = dot3(delta, right);
      if (fwdDist > 0.6 && fwdDist < 10.0 && Math.abs(latDist) < 2.0) {
        const push = (latDist >= 0 ? -1 : 1) * (2.0 - Math.abs(latDist)) * 0.65;
        avoidOffsetM += push * diff.aggro;
        if (fwdDist < 5.5 && Math.abs(latDist) < 1.45 && o.telemetry.speedMps < speedMps - 1.2) {
          carAheadSlow = true;
        }
      }
    }
    avoidOffsetM = clamp(avoidOffsetM, -1.35, 1.35);

    const safeHalfW = targetSample.widthM * 0.5 - 1.5;
    const targetLateral = offTrack
      ? 0
      : clamp(
          targetSample.racingLineOffsetM * 0.75 + this.laneBiasM + avoidOffsetM,
          -safeHalfW,
          safeHalfW
        );
    const targetPt = add3(targetSample.pos, scale3(targetSample.right, targetLateral));

    const toTarget = sub3(targetPt, self.pos);
    const xLocal = dot3(toTarget, right);
    const zLocal = -dot3(toTarget, fwd);
    const targetAngle = Math.atan2(xLocal, Math.max(0.5, zLocal));

    const steerGain = clamp(1.45 - speedMps * 0.015, 0.75, 1.45);
    const steer = clamp(targetAngle * steerGain, -1, 1);

    // Corner speed limit ahead (scan 8..52 m ahead for sharpest upcoming curvature)
    let maxAheadCurv = Math.abs(proj.sample.curvature);
    for (let d = 8; d <= 52; d += 6) {
      const s = track.sampleAtS(proj.sMeters + d);
      if (Math.abs(s.curvature) > maxAheadCurv) {
        maxAheadCurv = Math.abs(s.curvature);
      }
    }

    const maxLatAccel = cfg.tireNominalMu * 9.81 * 0.64 * diff.pace;
    const targetCornerSpeed =
      maxAheadCurv > 0.005 ? Math.sqrt(maxLatAccel / maxAheadCurv) : 45;
    const speedExcess = speedMps - targetCornerSpeed * diff.brakeMargin;

    let throttle = 0;
    let brake = 0;
    if (offTrack && speedMps > 12) {
      brake = 0.35;
      throttle = 0;
    } else if (carAheadSlow) {
      brake = 0.38;
      throttle = 0;
    } else if (speedExcess > 1.6) {
      // Modulate brake cleanly to avoid locking rear tires while turning
      const turnBrakeLimit = Math.abs(steer) > 0.35 ? 0.5 : 0.75;
      brake = clamp((speedExcess - 1.0) * 0.24, 0.15, turnBrakeLimit);
      throttle = 0;
    } else if (speedExcess > 0.2) {
      throttle = clamp(0.4 - speedExcess * 0.22, 0, 0.4);
    } else {
      throttle = clamp(diff.pace * (1.0 - Math.abs(steer) * 0.18), 0.4, 1.0);
    }

    let shiftUp = false;
    let shiftDown = false;
    if (cfg.drivetrainType === 'sequential') {
      if (
        self.telemetry.gear < cfg.gearRatios.length &&
        self.telemetry.rpm > cfg.redlineRpm - 900 &&
        !this.prevShiftUp &&
        throttle > 0.4
      ) {
        shiftUp = true;
      } else if (
        self.telemetry.gear > 1 &&
        self.telemetry.rpm < 7200 &&
        !this.prevShiftDown &&
        (brake > 0.1 || speedMps < 14)
      ) {
        shiftDown = true;
      }
    }
    this.prevShiftUp = shiftUp;
    this.prevShiftDown = shiftDown;

    return { throttle, brake, steer, shiftUp, shiftDown };
  }
}
