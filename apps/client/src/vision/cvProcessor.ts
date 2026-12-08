import {
  FilesetResolver,
  FaceLandmarker,
  HandLandmarker,
} from '@mediapipe/tasks-vision';

type WasmFileset = Parameters<typeof HandLandmarker.createFromOptions>[0];
import type {
  CalibrationProfile,
  CvSettings,
  GestureLabel,
  GestureState,
  LandmarkPoint,
} from '../input/controls.js';
import { DEFAULT_CV_SETTINGS } from '../input/controls.js';
import {
  classifyRuleBased,
  extractHandFeatures,
  GestureMlpClassifier,
  GestureStateMachine,
  type ExportedMlpWeights,
} from './classifier.js';
import { FaceTelemetryProcessor } from './faceTelemetry.js';
import { VirtualWheelProcessor } from './steering.js';

export interface CvOutputPacket {
  type: 'cv_result';
  captureTimestampMs: number;
  inferMs: number;
  handsDetected: number;
  handLandmarks: LandmarkPoint[][];
  steer: number;
  throttle: number;
  brake: number;
  nitro: boolean;
  hornEdge: boolean;
  resetEdge: boolean;
  gestureState: GestureState;
  ruleGesture: GestureLabel;
  mlpGesture: GestureLabel;
  mlpConfidence: number;
  rawAngleDeg: number;
  rawNormalizedSteer: number;
  calibrating: boolean;
  calibrationProgress: number;
  calibrationProfile?: CalibrationProfile;
  faceDetected: boolean;
  lookYawRad: number;
  headLeanRad: number;
  earAvg: number;
  blinkCount: number;
  drowsyAlert: boolean;
}

export class CvPipelineProcessor {
  private handLandmarker: HandLandmarker | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private readonly wheel = new VirtualWheelProcessor();
  private readonly mlp = new GestureMlpClassifier();
  private readonly stateMachine = new GestureStateMachine();
  private readonly faceProc = new FaceTelemetryProcessor();
  private readonly featScratch = new Float32Array(63);

  private settings: CvSettings = { ...DEFAULT_CV_SETTINGS };
  private lastInferMs = 0;
  private lastMpTimestampMs = 0;
  private prevGestureState: GestureState = 'no_hands';
  private pinchStartMs = 0;
  private hornFiredForPinch = false;
  private pendingFaceCalib = false;
  private faceCounter = 0;
  private cachedOrigin = '';
  private cachedDelegate: 'GPU' | 'CPU' = 'GPU';
  private cachedFileset: WasmFileset | null = null;
  private faceLoading = false;

  public async init(origin: string, enableFace = false): Promise<{ delegate: string; faceEnabled: boolean }> {
    const cleanOrigin = origin.replace(/\/$/, '');
    this.cachedOrigin = cleanOrigin;
    const wasmModuleFileset: WasmFileset = {
      wasmLoaderPath: `${cleanOrigin}/mediapipe/wasm/vision_wasm_module_internal.js`,
      wasmBinaryPath: `${cleanOrigin}/mediapipe/wasm/vision_wasm_module_internal.wasm`,
    };

    let fileset: WasmFileset = wasmModuleFileset;
    // Try explicit ES module WASM fileset first; fallback to MediaPipe resolver if needed
    let delegateUsed: 'GPU' | 'CPU' = 'GPU';
    const handModelUrl = `${cleanOrigin}/mediapipe/models/hand_landmarker.task`;
    const faceModelUrl = `${cleanOrigin}/mediapipe/models/face_landmarker.task`;

    try {
      this.handLandmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: handModelUrl, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    } catch {
      try {
        fileset = await FilesetResolver.forVisionTasks(`${cleanOrigin}/mediapipe/wasm`);
        this.handLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: handModelUrl, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      } catch {
        delegateUsed = 'CPU';
        this.handLandmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: handModelUrl, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      }
    }

    this.cachedFileset = fileset;
    this.cachedDelegate = delegateUsed;

    let faceReady = false;
    if (enableFace) {
      faceReady = await this.ensureFaceLandmarker(faceModelUrl);
    }

    return { delegate: delegateUsed, faceEnabled: faceReady };
  }

  private async ensureFaceLandmarker(faceModelUrl?: string): Promise<boolean> {
    if (this.faceLandmarker) return true;
    if (this.faceLoading || !this.cachedFileset) return false;
    this.faceLoading = true;
    const url = faceModelUrl ?? `${this.cachedOrigin}/mediapipe/models/face_landmarker.task`;
    try {
      this.faceLandmarker = await FaceLandmarker.createFromOptions(this.cachedFileset, {
        baseOptions: { modelAssetPath: url, delegate: this.cachedDelegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      return true;
    } catch {
      this.faceLandmarker = null;
      return false;
    } finally {
      this.faceLoading = false;
    }
  }

  public updateSettings(next: Partial<CvSettings>): void {
    this.settings = { ...this.settings, ...next };
    if (this.settings.headLookEnabled && !this.faceLandmarker) {
      void this.ensureFaceLandmarker();
    }
  }

  public startCalibration(nowMs: number): void {
    this.wheel.startCalibration(nowMs);
    this.pendingFaceCalib = true;
  }

  public setCalibration(profile: Partial<CalibrationProfile>): void {
    this.wheel.setCalibration(profile);
  }

  public loadMlpWeights(weights: ExportedMlpWeights): void {
    this.mlp.loadWeightsJson(weights);
  }

  public processFrame(source: TexImageSource, captureTimestampMs: number): CvOutputPacket {
    const t0 = performance.now();
    const dtSec = this.lastInferMs > 0 ? Math.min(0.25, Math.max(1 / 120, (t0 - this.lastInferMs) * 0.001)) : 1 / 30;
    this.lastInferMs = t0;

    // Strictly monotonic timestamp for MediaPipe VIDEO mode
    const mpTs = Math.max(this.lastMpTimestampMs + 1, Math.round(captureTimestampMs));
    this.lastMpTimestampMs = mpTs;

    const hands: LandmarkPoint[][] = [];
    if (this.handLandmarker) {
      const hRes = this.handLandmarker.detectForVideo(source, mpTs);
      if (hRes?.landmarks) {
        for (const lmList of hRes.landmarks) {
          hands.push(lmList.map((p) => ({ x: p.x, y: p.y, z: p.z })));
        }
      }
    }

    let faceLandmarks: LandmarkPoint[] | undefined;
    this.faceCounter = (this.faceCounter + 1) % 2;
    // Run face tracking at half-rate when hands active (~15 Hz) to keep budget well under 15 ms, or full-rate when idle
    if (this.faceLandmarker && this.settings.headLookEnabled && (this.faceCounter === 0 || hands.length === 0)) {
      const fRes = this.faceLandmarker.detectForVideo(source, mpTs);
      const firstFace = fRes?.faceLandmarks?.[0];
      if (firstFace) {
        faceLandmarks = firstFace.map((p) => ({ x: p.x, y: p.y, z: p.z }));
        if (this.pendingFaceCalib) {
          this.faceProc.calibrateNeutral(faceLandmarks, this.settings.mirrorWebcam);
          this.pendingFaceCalib = false;
        }
      }
    }

    const steerOut = this.wheel.update(hands, t0, dtSec, this.settings);

    // Gesture classification across detected hands (choose decisive palm/fist/pinch vote)
    let ruleLabel: GestureLabel = 'neutral_wheel';
    let mlpLabel: GestureLabel = 'neutral_wheel';
    let mlpConf = 0;

    if (hands.length > 0) {
      // Evaluate each hand and prioritize action gestures (brake fist > pinch > open palm > neutral)
      const priority: Record<GestureLabel, number> = {
        closed_fist: 4,
        pinch: 3,
        open_palm: 2,
        neutral_wheel: 1,
      };
      let bestRulePri = 0;
      let bestMlpPri = 0;

      for (let i = 0; i < hands.length; i++) {
        const hand = hands[i]!;
        const r = classifyRuleBased(hand);
        if (priority[r] > bestRulePri) {
          bestRulePri = priority[r];
          ruleLabel = r;
        }

        const isLeftGuess = (hand[0]?.x ?? 0.5) < 0.5;
        extractHandFeatures(hand, this.featScratch, isLeftGuess);
        const m = this.mlp.predict(this.featScratch);
        if (priority[m.label] > bestMlpPri || (m.label === mlpLabel && m.confidence > mlpConf)) {
          bestMlpPri = priority[m.label];
          mlpLabel = m.label;
          mlpConf = m.confidence;
        }
      }
    }

    const rawChosen: GestureState =
      hands.length === 0 ? 'no_hands' : this.settings.classifierMode === 'mlp' ? mlpLabel : ruleLabel;
    const stableGesture = this.stateMachine.update(
      rawChosen,
      this.settings.classifierMode === 'mlp' ? mlpConf : 0.9
    );

    // Map stable gesture state -> throttle, brake, horn/reset edges
    let throttle = 0;
    let brake = 0;
    if (hands.length > 0) {
      if (stableGesture === 'closed_fist') {
        brake = 1.0;
        throttle = 0;
      } else if (stableGesture === 'open_palm') {
        throttle = 1.0;
      } else if (this.settings.autoThrottle) {
        // Ergonomic Auto-Throttle mode prevents "gorilla arm" fatigue
        throttle = 0.92;
      }
    }

    let hornEdge = false;
    if (stableGesture === 'pinch') {
      if (this.prevGestureState !== 'pinch') {
        this.pinchStartMs = t0;
        this.hornFiredForPinch = false;
      }
      const heldMs = t0 - this.pinchStartMs;
      if (!this.hornFiredForPinch && heldMs >= 50) {
        hornEdge = true;
        this.hornFiredForPinch = true;
      }
    } else {
      this.hornFiredForPinch = false;
    }
    const resetEdge = false;
    this.prevGestureState = stableGesture;

    const faceOut = this.faceProc.update(faceLandmarks, t0, dtSec, this.settings.mirrorWebcam);
    const inferMs = performance.now() - t0;

    return {
      type: 'cv_result',
      captureTimestampMs,
      inferMs,
      handsDetected: hands.length,
      handLandmarks: hands,
      steer: steerOut.steer,
      throttle,
      brake,
      nitro: steerOut.nitroTriggered,
      hornEdge,
      resetEdge,
      gestureState: stableGesture,
      ruleGesture: ruleLabel,
      mlpGesture: mlpLabel,
      mlpConfidence: mlpConf,
      rawAngleDeg: steerOut.rawAngleDeg,
      rawNormalizedSteer: steerOut.rawNormalizedSteer,
      calibrating: steerOut.calibrating,
      calibrationProgress: steerOut.calibrationProgress,
      calibrationProfile: steerOut.calibrationProgress >= 1 ? this.wheel.getCalibration() : undefined,
      faceDetected: faceOut.faceDetected,
      lookYawRad: this.settings.headLookEnabled ? faceOut.lookYawRad : 0,
      headLeanRad: this.settings.headLookEnabled ? faceOut.headLeanRad : 0,
      earAvg: faceOut.earAvg,
      blinkCount: faceOut.blinkCount,
      drowsyAlert: faceOut.drowsyAlert,
    };
  }

  public dispose(): void {
    this.handLandmarker?.close();
    this.faceLandmarker?.close();
    this.handLandmarker = null;
    this.faceLandmarker = null;
    this.mlp.dispose();
  }
}
