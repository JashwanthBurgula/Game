export type InputSource = 'keyboard' | 'touch' | 'gamepad' | 'gesture';

export type GestureLabel = 'open_palm' | 'closed_fist' | 'pinch' | 'neutral_wheel';
export type GestureState = GestureLabel | 'no_hands';
export type ClassifierMode = 'mlp' | 'rule';
export type FilterPreset = 'balanced' | 'smooth' | 'unfiltered';

export interface CvSettings {
  enabled: boolean;
  autoThrottle: boolean;
  nitroEnabled: boolean;
  headLookEnabled: boolean;
  classifierMode: ClassifierMode;
  filterPreset: FilterPreset;
  steeringRangeDeg: number; // +/- angle mapped to full lock (default 42)
  deadzoneDeg: number; // default 5
  expo: number; // response curve exponent (default 1.45)
  mirrorWebcam: boolean;
  showDebugOverlay: boolean;
}

export interface CalibrationProfile {
  calibrated: boolean;
  centerAngleRad: number;
  rangeRad: number;
  neutralHandScale: number;
  neutralHeadYawRad: number;
  neutralHeadRollRad: number;
}

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export interface UnifiedControls {
  // Primary vehicle controls read at 60/120 Hz without allocating
  steer: number; // -1..+1
  throttle: number; // 0..1
  brake: number; // 0..1
  nitro: boolean;
  horn: boolean;
  reset: boolean;
  autoAccel: boolean;
  lookYawRad: number;
  headLeanRad: number;
  source: InputSource;

  // Live CV telemetry (updated asynchronously by CV worker)
  cvActive: boolean;
  cvInitializing: boolean;
  cvError: string | null;
  handsDetected: number;
  gestureState: GestureState;
  ruleGesture: GestureLabel;
  mlpGesture: GestureLabel;
  mlpConfidence: number;
  nitroTriggered: boolean;
  rawSteerAngleDeg: number;
  rawNormalizedSteer: number;
  filteredSteer: number;
  cvFps: number;
  inferMs: number;
  totalLatencyMs: number;
  earAvg: number;
  drowsyAlert: boolean;
  blinkCount: number;
  calibrating: boolean;
  calibrationProgress: number; // 0..1
  handLandmarks: LandmarkPoint[][];
  faceDetected: boolean;
  lastCvUpdateMs: number;
}

export const DEFAULT_CV_SETTINGS: CvSettings = {
  enabled: false,
  autoThrottle: true,
  nitroEnabled: true,
  headLookEnabled: false,
  classifierMode: 'mlp',
  filterPreset: 'balanced',
  steeringRangeDeg: 42,
  deadzoneDeg: 5,
  expo: 1.45,
  mirrorWebcam: true,
  showDebugOverlay: true,
};

export const DEFAULT_CALIBRATION: CalibrationProfile = {
  calibrated: false,
  centerAngleRad: 0,
  rangeRad: (42 * Math.PI) / 180,
  neutralHandScale: 0.16,
  neutralHeadYawRad: 0,
  neutralHeadRollRad: 0,
};

/**
 * Shared latest-value control state read by the 60/120 Hz game loop.
 * Mutated in place to maintain latest-value semantics and zero GC pressure.
 */
export const controls: UnifiedControls = {
  steer: 0,
  throttle: 0,
  brake: 0,
  nitro: false,
  horn: false,
  reset: false,
  autoAccel: false,
  lookYawRad: 0,
  headLeanRad: 0,
  source: 'keyboard',

  cvActive: false,
  cvInitializing: false,
  cvError: null,
  handsDetected: 0,
  gestureState: 'no_hands',
  ruleGesture: 'neutral_wheel',
  mlpGesture: 'neutral_wheel',
  mlpConfidence: 0,
  nitroTriggered: false,
  rawSteerAngleDeg: 0,
  rawNormalizedSteer: 0,
  filteredSteer: 0,
  cvFps: 0,
  inferMs: 0,
  totalLatencyMs: 0,
  earAvg: 0.3,
  drowsyAlert: false,
  blinkCount: 0,
  calibrating: false,
  calibrationProgress: 0,
  handLandmarks: [],
  faceDetected: false,
  lastCvUpdateMs: 0,
};

export function resetCvTelemetry(): void {
  controls.steer = 0;
  controls.throttle = 0;
  controls.brake = 0;
  controls.nitro = false;
  controls.horn = false;
  controls.reset = false;
  controls.lookYawRad = 0;
  controls.headLeanRad = 0;
  controls.cvActive = false;
  controls.cvInitializing = false;
  controls.handsDetected = 0;
  controls.gestureState = 'no_hands';
  controls.nitroTriggered = false;
  controls.rawSteerAngleDeg = 0;
  controls.rawNormalizedSteer = 0;
  controls.filteredSteer = 0;
  controls.cvFps = 0;
  controls.inferMs = 0;
  controls.totalLatencyMs = 0;
  controls.drowsyAlert = false;
  controls.calibrating = false;
  controls.calibrationProgress = 0;
  controls.handLandmarks = [];
  controls.faceDetected = false;
  if (controls.source === 'gesture') {
    controls.source = 'keyboard';
  }
}
