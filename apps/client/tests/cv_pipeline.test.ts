import { describe, expect, it } from 'vitest';
import { DEFAULT_CV_SETTINGS, type LandmarkPoint } from '../src/input/controls.js';
import { CvMetricsTracker } from '../src/tools/metrics.js';
import { GestureDatasetRecorder } from '../src/tools/recorder.js';
import {
  classifyRuleBased,
  extractHandFeatures,
  GestureMlpClassifier,
  GestureStateMachine,
} from '../src/vision/classifier.js';
import { FaceTelemetryProcessor } from '../src/vision/faceTelemetry.js';
import { FILTER_PRESETS, OneEuroFilter } from '../src/vision/oneEuro.js';
import { VirtualWheelProcessor } from '../src/vision/steering.js';

function makeHand(pose: 'open_palm' | 'closed_fist' | 'pinch', cx = 0.5, cy = 0.5, scale = 0.16): LandmarkPoint[] {
  const pts: LandmarkPoint[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  // Wrist & knuckles
  pts[0] = { x: cx, y: cy, z: 0 };
  pts[5] = { x: cx - scale * 0.28, y: cy - scale * 0.92, z: 0 };
  pts[9] = { x: cx, y: cy - scale, z: 0 };
  pts[13] = { x: cx + scale * 0.26, y: cy - scale * 0.94, z: 0 };
  pts[17] = { x: cx + scale * 0.52, y: cy - scale * 0.80, z: 0 };

  if (pose === 'open_palm') {
    pts[4] = { x: cx - scale * 0.88, y: cy - scale * 1.05, z: -0.02 };
    pts[6] = { x: cx - scale * 0.30, y: cy - scale * 1.35, z: 0 };
    pts[8] = { x: cx - scale * 0.33, y: cy - scale * 1.92, z: -0.02 };
    pts[10] = { x: cx, y: cy - scale * 1.48, z: 0 };
    pts[12] = { x: cx, y: cy - scale * 2.08, z: -0.02 };
    pts[14] = { x: cx + scale * 0.28, y: cy - scale * 1.38, z: 0 };
    pts[16] = { x: cx + scale * 0.31, y: cy - scale * 1.94, z: -0.02 };
    pts[18] = { x: cx + scale * 0.56, y: cy - scale * 1.16, z: 0 };
    pts[20] = { x: cx + scale * 0.60, y: cy - scale * 1.62, z: -0.01 };
  } else if (pose === 'closed_fist') {
    pts[4] = { x: cx - scale * 0.15, y: cy - scale * 0.78, z: -0.05 };
    for (const [tip, pip, xOff] of [
      [8, 6, -0.25],
      [12, 10, 0],
      [16, 14, 0.24],
      [20, 18, 0.45],
    ] as const) {
      pts[pip] = { x: cx + scale * xOff, y: cy - scale * 1.15, z: -0.02 };
      pts[tip] = { x: cx + scale * xOff, y: cy - scale * 0.65, z: -0.05 };
    }
  } else {
    // Pinch: thumb tip (#4) & index tip (#8) meet while middle/ring/pinky remain extended
    pts[4] = { x: cx - scale * 0.31, y: cy - scale * 1.41, z: -0.04 };
    pts[6] = { x: cx - scale * 0.29, y: cy - scale * 1.25, z: -0.02 };
    pts[8] = { x: cx - scale * 0.30, y: cy - scale * 1.39, z: -0.04 };
    pts[10] = { x: cx, y: cy - scale * 1.48, z: 0 };
    pts[12] = { x: cx, y: cy - scale * 2.08, z: -0.02 };
    pts[14] = { x: cx + scale * 0.28, y: cy - scale * 1.38, z: 0 };
    pts[16] = { x: cx + scale * 0.31, y: cy - scale * 1.94, z: -0.02 };
    pts[18] = { x: cx + scale * 0.56, y: cy - scale * 1.16, z: 0 };
    pts[20] = { x: cx + scale * 0.60, y: cy - scale * 1.62, z: -0.01 };
  }
  return pts;
}

describe('Apex Kart CV Signal, Steering & ML Pipeline', () => {
  it('OneEuroFilter cuts high-frequency jitter while remaining responsive on turns', () => {
    const f = new OneEuroFilter(FILTER_PRESETS.balanced);
    const dt = 1 / 30;
    let rawSq = 0;
    let filtSq = 0;
    let prevRaw = 0;
    let prevFilt = 0;
    for (let i = 0; i < 60; i++) {
      const raw = (i % 2 === 0 ? 1 : -1) * 0.08;
      const out = f.filter(raw, dt);
      if (i > 0) {
        rawSq += (raw - prevRaw) ** 2;
        filtSq += (out - prevFilt) ** 2;
      }
      prevRaw = raw;
      prevFilt = out;
    }
    expect(Math.sqrt(filtSq / 59)).toBeLessThan(Math.sqrt(rawSq / 59) * 0.5);

    // Step turn settles fast
    let stepped = 0;
    for (let i = 0; i < 10; i++) stepped = f.filter(0.95, dt);
    expect(stepped).toBeGreaterThan(0.75);
  });

  it('VirtualWheelProcessor calibrates neutral offset, obeys 5 deg deadzone, and decays smoothly on tracking loss', () => {
    const wheel = new VirtualWheelProcessor();
    const dt = 1 / 30;
    const settings = { ...DEFAULT_CV_SETTINGS, mirrorWebcam: false };

    // Hold tilted neutral wheel (~11 deg) during 2s calibration
    wheel.startCalibration(0);
    for (let t = 50; t <= 2100; t += 100) {
      const l = makeHand('open_palm', 0.30, 0.50);
      const r = makeHand('open_palm', 0.70, 0.58);
      wheel.update([l, r], t, dt, settings);
    }
    const calib = wheel.getCalibration();
    expect(calib.calibrated).toBe(true);

    // Same tilted pose now reads ~0 steering inside dead zone
    const centered = wheel.update(
      [makeHand('open_palm', 0.30, 0.50), makeHand('open_palm', 0.70, 0.58)],
      2200,
      dt,
      settings
    );
    expect(Math.abs(centered.steer)).toBeLessThan(0.08);

    // Steer hard right (right wrist tilted ~45 deg past calibrated neutral)
    let rightOut = centered;
    for (let t = 2233; t <= 2600; t += 33) {
      rightOut = wheel.update(
        [makeHand('open_palm', 0.30, 0.34), makeHand('open_palm', 0.70, 0.82)],
        t,
        dt,
        settings
      );
    }
    expect(rightOut.steer).toBeGreaterThan(0.6);

    // Lose hands briefly (100ms): holds value, never snaps to 0
    const held = wheel.update([], 2700, dt, settings);
    expect(held.steer).toBeGreaterThan(0.5);

    // Lose hands longer (900ms): eases smoothly back toward center
    let decayed = held;
    for (let t = 2800; t <= 3700; t += 50) {
      decayed = wheel.update([], t, 0.05, settings);
    }
    expect(decayed.steer).toBeLessThan(0.2);
  });

  it('Nitro push detector triggers when both hands surge toward camera', () => {
    const wheel = new VirtualWheelProcessor();
    const settings = { ...DEFAULT_CV_SETTINGS, mirrorWebcam: false, nitroEnabled: true };
    const dt = 1 / 30;
    for (let i = 0; i < 15; i++) {
      wheel.update([makeHand('open_palm', 0.32, 0.55, 0.14), makeHand('open_palm', 0.68, 0.55, 0.14)], i * 33, dt, settings);
    }
    const push = wheel.update(
      [makeHand('open_palm', 0.32, 0.55, 0.25), makeHand('open_palm', 0.68, 0.55, 0.25)],
      16 * 33,
      dt,
      settings
    );
    expect(push.nitroTriggered).toBe(true);
  });

  it('Rule-based, 63-D MLP classifier, and hysteresis state machine agree cleanly', () => {
    const mlp = new GestureMlpClassifier();
    const sm = new GestureStateMachine();
    const feat = new Float32Array(63);

    for (const pose of ['open_palm', 'closed_fist', 'pinch'] as const) {
      const h = makeHand(pose);
      expect(classifyRuleBased(h)).toBe(pose);
      extractHandFeatures(h, feat, false);
      const pred = mlp.predict(feat);
      expect(pred.label).toBe(pose);
      expect(pred.confidence).toBeGreaterThan(0.48);
    }

    // Single-frame noisy glitch does not flip stable state
    sm.update('open_palm', 0.9);
    sm.update('open_palm', 0.9);
    expect(sm.getState()).toBe('open_palm');
    sm.update('closed_fist', 0.9);
    expect(sm.getState()).toBe('open_palm');
    sm.update('closed_fist', 0.9);
    expect(sm.getState()).toBe('closed_fist');
  });

  it('FaceTelemetryProcessor computes head yaw & detects drowsiness on prolonged eye closure', () => {
    const faceProc = new FaceTelemetryProcessor();
    const makeFace = (noseDx: number, earScale: number): LandmarkPoint[] => {
      const lms: LandmarkPoint[] = Array.from({ length: 470 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
      lms[1] = { x: 0.5 + noseDx, y: 0.52, z: -0.05 };
      lms[33] = { x: 0.38, y: 0.45, z: 0 };
      lms[133] = { x: 0.44, y: 0.45, z: 0 };
      lms[160] = { x: 0.40, y: 0.45 - 0.03 * earScale, z: 0 };
      lms[158] = { x: 0.42, y: 0.45 - 0.03 * earScale, z: 0 };
      lms[153] = { x: 0.42, y: 0.45 + 0.03 * earScale, z: 0 };
      lms[144] = { x: 0.40, y: 0.45 + 0.03 * earScale, z: 0 };

      lms[362] = { x: 0.56, y: 0.45, z: 0 };
      lms[263] = { x: 0.62, y: 0.45, z: 0 };
      lms[385] = { x: 0.58, y: 0.45 - 0.03 * earScale, z: 0 };
      lms[387] = { x: 0.60, y: 0.45 - 0.03 * earScale, z: 0 };
      lms[373] = { x: 0.60, y: 0.45 + 0.03 * earScale, z: 0 };
      lms[380] = { x: 0.58, y: 0.45 + 0.03 * earScale, z: 0 };
      return lms;
    };

    const turned = faceProc.update(makeFace(0.08, 1.0), 100, 1 / 30, false);
    expect(Math.abs(turned.lookYawRad)).toBeGreaterThan(0.2);
    expect(turned.drowsyAlert).toBe(false);

    // Eyes closed > 900 ms triggers drowsy alert
    faceProc.update(makeFace(0, 0.12), 200, 1 / 30, false);
    const drowsy = faceProc.update(makeFace(0, 0.12), 1200, 1 / 30, false);
    expect(drowsy.drowsyAlert).toBe(true);
  });

  it('GestureDatasetRecorder and CvMetricsTracker export valid JSONL and ablation CSV', () => {
    const rec = new GestureDatasetRecorder();
    rec.setMeta({ lighting: 'low_light' });
    rec.setRecordingLabel('closed_fist');
    rec.recordFrame([makeHand('closed_fist')]);
    const counts = rec.getCounts();
    expect(counts.total).toBe(1);
    expect(counts.closed_fist).toBe(1);
    const parsed = JSON.parse(rec.exportJsonl());
    expect(parsed.features63.length).toBe(63);
    expect(parsed.meta.lighting).toBe('low_light');

    const tracker = new CvMetricsTracker();
    tracker.pushSample({
      tMs: 100,
      source: 'gesture',
      gameFps: 60,
      cvFps: 30,
      inferMs: 14,
      totalLatencyMs: 62,
      rawSteer: 0.1,
      filteredSteer: 0.05,
      throttle: 1,
      brake: 0,
      speedKmh: 65,
      offTrack: false,
      ruleMatchMlp: true,
    });
    const csv = tracker.exportCsv();
    expect(csv.split('\n').length).toBe(2);
    expect(tracker.getSummary().avgLatencyMs).toBeCloseTo(62);
  });
});
