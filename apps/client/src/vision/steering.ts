import { clamp } from '@apex/shared';
import type { CalibrationProfile, CvSettings, LandmarkPoint } from '../input/controls.js';
import { FILTER_PRESETS, OneEuroFilter } from './oneEuro.js';

export interface SteeringFrameOutput {
  steer: number;
  rawNormalizedSteer: number;
  rawAngleDeg: number;
  handScale: number;
  nitroTriggered: boolean;
  calibrating: boolean;
  calibrationProgress: number;
}

function wrapAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Computes average hand palm scale (wrist #0 to middle finger MCP #9) across detected hands.
 */
export function computeAverageHandScale(hands: readonly LandmarkPoint[][]): number {
  if (hands.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (const h of hands) {
    const wrist = h[0];
    const mcp = h[9];
    if (!wrist || !mcp) continue;
    sum += Math.hypot(mcp.x - wrist.x, mcp.y - wrist.y);
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Converts 1 or 2 MediaPipe hand skeletons into calibrated, filtered virtual steering
 * plus forward-push nitro detection and non-snapping tracking-loss decay.
 */
export class VirtualWheelProcessor {
  private readonly steerFilter = new OneEuroFilter(FILTER_PRESETS.balanced);
  private readonly scaleFilter = new OneEuroFilter({ minCutoff: 3.5, beta: 0.12, dCutoff: 1.0 });

  private calibration: CalibrationProfile = {
    calibrated: false,
    centerAngleRad: 0,
    rangeRad: (42 * Math.PI) / 180,
    neutralHandScale: 0.16,
    neutralHeadYawRad: 0,
    neutralHeadRollRad: 0,
  };

  private calibrating = false;
  private calibStartMs = 0;
  private readonly calibDurationMs = 2000;
  private calibAngleSinSum = 0;
  private calibAngleCosSum = 0;
  private calibScaleSum = 0;
  private calibSamples = 0;

  private lastHandsSeenMs = 0;
  private lastSteer = 0;
  private prevFilteredScale = 0;
  private scaleBaseline = 0;
  private nitroCooldownUntilMs = 0;
  private nitroActiveUntilMs = 0;

  public getCalibration(): CalibrationProfile {
    return { ...this.calibration };
  }

  public setCalibration(profile: Partial<CalibrationProfile>): void {
    this.calibration = { ...this.calibration, ...profile };
  }

  public startCalibration(nowMs: number): void {
    this.calibrating = true;
    this.calibStartMs = nowMs;
    this.calibAngleSinSum = 0;
    this.calibAngleCosSum = 0;
    this.calibScaleSum = 0;
    this.calibSamples = 0;
  }

  public update(
    hands: readonly LandmarkPoint[][],
    nowMs: number,
    dtSec: number,
    settings: Pick<CvSettings, 'filterPreset' | 'steeringRangeDeg' | 'deadzoneDeg' | 'expo' | 'mirrorWebcam' | 'nitroEnabled'>
  ): SteeringFrameOutput {
    this.steerFilter.setParams(FILTER_PRESETS[settings.filterPreset]);

    const rangeRad = clamp((settings.steeringRangeDeg * Math.PI) / 180, 0.25, 1.35);
    const deadzoneNorm = clamp(settings.deadzoneDeg / Math.max(10, settings.steeringRangeDeg), 0, 0.35);

    if (hands.length === 0) {
      const elapsedLostMs = nowMs - this.lastHandsSeenMs;
      // Hold last steering briefly (~220 ms), then smoothly ease back to center. Never snap.
      if (elapsedLostMs > 220) {
        this.lastSteer *= Math.exp(-dtSec / 0.24);
        if (Math.abs(this.lastSteer) < 0.004) this.lastSteer = 0;
      }
      this.steerFilter.reset(this.lastSteer);
      return {
        steer: this.lastSteer,
        rawNormalizedSteer: this.lastSteer,
        rawAngleDeg: 0,
        handScale: 0,
        nitroTriggered: nowMs < this.nitroActiveUntilMs,
        calibrating: this.calibrating,
        calibrationProgress: this.calibrating
          ? clamp((nowMs - this.calibStartMs) / this.calibDurationMs, 0, 1)
          : 0,
      };
    }

    this.lastHandsSeenMs = nowMs;
    const handScale = computeAverageHandScale(hands);

    // Order wrists left -> right in mirrored viewer space
    let wheelAngleRad = 0;
    if (hands.length >= 2) {
      const wA = hands[0]![0]!;
      const wB = hands[1]![0]!;
      const xA = settings.mirrorWebcam ? 1 - wA.x : wA.x;
      const xB = settings.mirrorWebcam ? 1 - wB.x : wB.x;
      const leftW = xA <= xB ? { x: xA, y: wA.y } : { x: xB, y: wB.y };
      const rightW = xA <= xB ? { x: xB, y: wB.y } : { x: xA, y: wA.y };
      // Right wrist lower on screen (larger y) => clockwise turn => steer > 0 (turn right)
      wheelAngleRad = Math.atan2(rightW.y - leftW.y, Math.max(0.04, rightW.x - leftW.x));
    } else {
      // Single-hand graceful fallback: tilt of wrist->middle-MCP vertical axis
      const w = hands[0]![0]!;
      const m = hands[0]![9]!;
      const dx = (settings.mirrorWebcam ? 1 - m.x : m.x) - (settings.mirrorWebcam ? 1 - w.x : w.x);
      const dy = m.y - w.y;
      wheelAngleRad = clamp(Math.atan2(dx, -dy) * 0.85, -rangeRad, rangeRad);
    }

    // 2-second neutral pose calibration
    let calibrationProgress = 0;
    if (this.calibrating) {
      calibrationProgress = clamp((nowMs - this.calibStartMs) / this.calibDurationMs, 0, 1);
      if (hands.length >= 2) {
        this.calibAngleSinSum += Math.sin(wheelAngleRad);
        this.calibAngleCosSum += Math.cos(wheelAngleRad);
        this.calibScaleSum += handScale;
        this.calibSamples += 1;
      }
      if (nowMs - this.calibStartMs >= this.calibDurationMs) {
        this.calibrating = false;
        if (this.calibSamples >= 5) {
          this.calibration.centerAngleRad = Math.atan2(this.calibAngleSinSum, this.calibAngleCosSum);
          this.calibration.rangeRad = rangeRad;
          this.calibration.neutralHandScale = Math.max(0.08, this.calibScaleSum / this.calibSamples);
          this.calibration.calibrated = true;
          this.scaleBaseline = this.calibration.neutralHandScale;
        }
        calibrationProgress = 1;
      }
    }

    const centeredAngle = wrapAngleRad(wheelAngleRad - this.calibration.centerAngleRad);
    const rawLinear = clamp(centeredAngle / rangeRad, -1, 1);

    // Dead zone + exponential precision curve
    let shaped = 0;
    const absLin = Math.abs(rawLinear);
    if (absLin > deadzoneNorm) {
      const scaled = (absLin - deadzoneNorm) / (1 - deadzoneNorm);
      shaped = Math.sign(rawLinear) * Math.pow(clamp(scaled, 0, 1), clamp(settings.expo, 1.0, 2.5));
    }

    const filteredSteer = clamp(this.steerFilter.filter(shaped, dtSec), -1, 1);
    this.lastSteer = filteredSteer;

    // Nitro forward-push detection: quick positive palm-scale surge + ratio above baseline
    const filteredScale = this.scaleFilter.filter(handScale, dtSec);
    if (this.scaleBaseline <= 0.001) {
      this.scaleBaseline = filteredScale;
    } else {
      // Slowly track neutral posture while preventing boost surge from raising baseline rapidly
      const alphaBase = nowMs < this.nitroActiveUntilMs ? 0.005 : 0.025;
      this.scaleBaseline = this.scaleBaseline * (1 - alphaBase) + filteredScale * alphaBase;
    }

    const scaleVel = this.prevFilteredScale > 0 ? (filteredScale - this.prevFilteredScale) / Math.max(1 / 120, dtSec) : 0;
    this.prevFilteredScale = filteredScale;

    if (
      settings.nitroEnabled &&
      hands.length >= 2 &&
      nowMs > this.nitroCooldownUntilMs &&
      filteredScale > this.scaleBaseline * 1.18 &&
      scaleVel > 0.12
    ) {
      this.nitroActiveUntilMs = nowMs + 1350;
      this.nitroCooldownUntilMs = nowMs + 3200;
    }

    return {
      steer: filteredSteer,
      rawNormalizedSteer: rawLinear,
      rawAngleDeg: (centeredAngle * 180) / Math.PI,
      handScale: filteredScale,
      nitroTriggered: nowMs < this.nitroActiveUntilMs,
      calibrating: this.calibrating,
      calibrationProgress,
    };
  }
}
