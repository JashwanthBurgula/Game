import { clamp } from '@apex/shared';
import type { LandmarkPoint } from '../input/controls.js';
import { OneEuroFilter } from './oneEuro.js';

export interface FaceTelemetryOutput {
  faceDetected: boolean;
  lookYawRad: number;
  headLeanRad: number;
  earAvg: number;
  blinkCount: number;
  drowsyAlert: boolean;
}

// Standard 6-point Eye Aspect Ratio indices in MediaPipe 468/478 Face Landmarker
const LEFT_EYE = [33, 160, 158, 133, 153, 144] as const;
const RIGHT_EYE = [362, 385, 387, 263, 373, 380] as const;

function computeEyeAspectRatio(
  lms: readonly LandmarkPoint[],
  idx: readonly [number, number, number, number, number, number]
): number {
  const p1 = lms[idx[0]];
  const p2 = lms[idx[1]];
  const p3 = lms[idx[2]];
  const p4 = lms[idx[3]];
  const p5 = lms[idx[4]];
  const p6 = lms[idx[5]];
  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return 0.3;

  const v1 = Math.hypot(p2.x - p6.x, p2.y - p6.y);
  const v2 = Math.hypot(p3.x - p5.x, p3.y - p5.y);
  const h = Math.max(1e-4, Math.hypot(p1.x - p4.x, p1.y - p4.y));
  return (v1 + v2) / (2 * h);
}

/**
 * Extracts smoothed head yaw (camera look), head roll (body lean), and
 * Eye Aspect Ratio (blink + drowsiness alert) from MediaPipe Face Landmarker.
 */
export class FaceTelemetryProcessor {
  private readonly yawFilter = new OneEuroFilter({ minCutoff: 1.1, beta: 0.04, dCutoff: 1.0 });
  private readonly rollFilter = new OneEuroFilter({ minCutoff: 1.0, beta: 0.03, dCutoff: 1.0 });

  private blinkCount = 0;
  private eyesClosed = false;
  private eyesClosedSinceMs = 0;
  private neutralYawOffset = 0;
  private neutralRollOffset = 0;

  public calibrateNeutral(faceLandmarks: readonly LandmarkPoint[], mirrorWebcam: boolean): void {
    const raw = this.extractHeadAngles(faceLandmarks, mirrorWebcam);
    this.neutralYawOffset = raw.yawRad;
    this.neutralRollOffset = raw.rollRad;
  }

  private extractHeadAngles(
    lms: readonly LandmarkPoint[],
    mirrorWebcam: boolean
  ): { yawRad: number; rollRad: number } {
    const nose = lms[1];
    const leftEyeOuter = lms[33];
    const rightEyeOuter = lms[263];
    if (!nose || !leftEyeOuter || !rightEyeOuter) {
      return { yawRad: 0, rollRad: 0 };
    }

    const lx = mirrorWebcam ? 1 - leftEyeOuter.x : leftEyeOuter.x;
    const rx = mirrorWebcam ? 1 - rightEyeOuter.x : rightEyeOuter.x;
    const nx = mirrorWebcam ? 1 - nose.x : nose.x;

    const midX = (lx + rx) * 0.5;
    const eyeSpan = Math.max(0.03, Math.hypot(rx - lx, rightEyeOuter.y - leftEyeOuter.y));

    // Yaw: nose horizontal displacement relative to eye midpoint (~ -0.95 .. +0.95 rad)
    const rawYaw = clamp(((midX - nx) / eyeSpan) * 2.1, -1.0, 1.0);
    // Roll: slope between eyes
    const rawRoll = clamp(Math.atan2(rightEyeOuter.y - leftEyeOuter.y, rx - lx), -0.45, 0.45);
    return { yawRad: rawYaw, rollRad: rawRoll };
  }

  public update(
    faceLandmarks: readonly LandmarkPoint[] | undefined,
    nowMs: number,
    dtSec: number,
    mirrorWebcam: boolean
  ): FaceTelemetryOutput {
    if (!faceLandmarks || faceLandmarks.length < 390) {
      this.eyesClosed = false;
      return {
        faceDetected: false,
        lookYawRad: this.yawFilter.filter(0, dtSec),
        headLeanRad: this.rollFilter.filter(0, dtSec),
        earAvg: 0.3,
        blinkCount: this.blinkCount,
        drowsyAlert: false,
      };
    }

    const { yawRad, rollRad } = this.extractHeadAngles(faceLandmarks, mirrorWebcam);
    const centeredYaw = yawRad - this.neutralYawOffset;
    const centeredRoll = rollRad - this.neutralRollOffset;

    // 6-degree head yaw deadzone so looking straight down the straight stays rock steady
    const yawDead = Math.abs(centeredYaw) < 0.11 ? 0 : centeredYaw - Math.sign(centeredYaw) * 0.11;
    const smoothYaw = clamp(this.yawFilter.filter(yawDead, dtSec), -0.95, 0.95);
    const smoothRoll = clamp(this.rollFilter.filter(centeredRoll, dtSec), -0.25, 0.25);

    const earL = computeEyeAspectRatio(faceLandmarks, LEFT_EYE);
    const earR = computeEyeAspectRatio(faceLandmarks, RIGHT_EYE);
    const earAvg = (earL + earR) * 0.5;

    const earThreshold = 0.205;
    if (earAvg < earThreshold) {
      if (!this.eyesClosed) {
        this.eyesClosed = true;
        this.eyesClosedSinceMs = nowMs;
      }
    } else if (this.eyesClosed) {
      this.eyesClosed = false;
      const closedMs = nowMs - this.eyesClosedSinceMs;
      if (closedMs >= 55 && closedMs <= 650) {
        this.blinkCount += 1;
      }
    }

    const drowsyAlert = this.eyesClosed && nowMs - this.eyesClosedSinceMs > 850;
    return {
      faceDetected: true,
      lookYawRad: smoothYaw,
      headLeanRad: smoothRoll,
      earAvg,
      blinkCount: this.blinkCount,
      drowsyAlert,
    };
  }
}
