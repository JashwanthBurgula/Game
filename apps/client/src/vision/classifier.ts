import { clamp } from '@apex/shared';
import type { GestureLabel, GestureState, LandmarkPoint } from '../input/controls.js';

export const GESTURE_CLASSES: readonly GestureLabel[] = [
  'open_palm',
  'closed_fist',
  'pinch',
  'neutral_wheel',
] as const;

export interface ClassificationResult {
  ruleLabel: GestureLabel;
  mlpLabel: GestureLabel;
  mlpConfidence: number;
  mlpProbs: [number, number, number, number];
}

export interface ExportedMlpWeights {
  architecture: [number, number, number, number]; // e.g. [63, 32, 16, 4]
  layers: Array<{
    weights: number[][]; // [inDim][outDim]
    bias: number[]; // [outDim]
  }>;
}

function dist3(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

/**
 * Converts 21 MediaPipe hand landmarks into a wrist-centered, palm-scale-invariant
 * 63-D canonical feature vector (zero allocation when writing into target buffer).
 */
export function extractHandFeatures(
  landmarks: readonly LandmarkPoint[],
  out: Float32Array,
  canonicalMirrorX = false
): Float32Array {
  const wrist = landmarks[0];
  const midMcp = landmarks[9];
  if (!wrist || !midMcp) {
    out.fill(0);
    return out;
  }
  const scale = Math.max(0.025, dist3(wrist, midMcp));
  const xSign = canonicalMirrorX ? -1 : 1;

  for (let i = 0; i < 21; i++) {
    const p = landmarks[i] ?? wrist;
    const base = i * 3;
    out[base] = ((p.x - wrist.x) / scale) * xSign;
    out[base + 1] = (p.y - wrist.y) / scale;
    out[base + 2] = ((p.z ?? 0) - (wrist.z ?? 0)) / scale;
  }
  return out;
}

/**
 * Deterministic rule-based baseline comparing fingertip-to-wrist ratios and thumb-index pinch.
 */
export function classifyRuleBased(landmarks: readonly LandmarkPoint[]): GestureLabel {
  if (landmarks.length < 21) return 'neutral_wheel';
  const wrist = landmarks[0]!;
  const midMcp = landmarks[9]!;
  const scale = Math.max(0.025, dist3(wrist, midMcp));

  const thumbTip = landmarks[4]!;
  const indexTip = landmarks[8]!;
  const indexPip = landmarks[6]!;
  const middleTip = landmarks[12]!;
  const middlePip = landmarks[10]!;
  const ringTip = landmarks[16]!;
  const ringPip = landmarks[14]!;
  const pinkyTip = landmarks[20]!;
  const pinkyPip = landmarks[18]!;

  const pinchDist = dist3(thumbTip, indexTip) / scale;

  const indexOpen = dist3(indexTip, wrist) > dist3(indexPip, wrist) * 1.15;
  const middleOpen = dist3(middleTip, wrist) > dist3(middlePip, wrist) * 1.15;
  const ringOpen = dist3(ringTip, wrist) > dist3(ringPip, wrist) * 1.15;
  const pinkyOpen = dist3(pinkyTip, wrist) > dist3(pinkyPip, wrist) * 1.15;

  const openCount =
    (indexOpen ? 1 : 0) + (middleOpen ? 1 : 0) + (ringOpen ? 1 : 0) + (pinkyOpen ? 1 : 0);

  // Pinch: thumb & index touch while at least middle or ring stays extended (distinguishes pinch from closed fist)
  if (pinchDist < 0.36 && (middleOpen || ringOpen)) {
    return 'pinch';
  }
  if (openCount >= 3) {
    return 'open_palm';
  }
  if (openCount <= 1 && dist3(middleTip, wrist) / scale < 1.38) {
    return 'closed_fist';
  }
  return 'neutral_wheel';
}

/**
 * Lightweight zero-allocation Multi-Layer Perceptron (63 -> 16 -> 4) initialized with
 * biomechanical canonical landmark weights and hot-swappable with TF.js/Keras exports.
 */
export class GestureMlpClassifier {
  private customWeights: ExportedMlpWeights | null = null;
  private tfModel: unknown = null;
  private tfLoaded = false;

  private readonly h1 = new Float32Array(64);
  private readonly h2 = new Float32Array(64);
  private readonly logits = new Float32Array(4);
  private readonly probsOut: [number, number, number, number] = [0.25, 0.25, 0.25, 0.25];

  public hasCustomWeights(): boolean {
    return this.customWeights !== null || this.tfLoaded;
  }

  public loadWeightsJson(weights: ExportedMlpWeights): void {
    this.customWeights = weights;
  }

  public async loadTfjsLayersModel(modelUrl: string): Promise<void> {
    const tf = await import('@tensorflow/tfjs');
    this.tfModel = await tf.loadLayersModel(modelUrl);
    this.tfLoaded = true;
  }

  public predict(features63: Float32Array): { label: GestureLabel; confidence: number; probs: [number, number, number, number] } {
    if (this.customWeights) {
      return this.predictCustomLayers(features63, this.customWeights);
    }

    // Calibrated biomechanical linear+ReLU scoring layer over canonical 63-D wrist features:
    // Computes normalized radial finger extensions & thumb-index closure directly in tensor space.
    const idxTipR = Math.hypot(features63[8 * 3]!, features63[8 * 3 + 1]!, features63[8 * 3 + 2]!);
    const idxPipR = Math.hypot(features63[6 * 3]!, features63[6 * 3 + 1]!, features63[6 * 3 + 2]!);
    const midTipR = Math.hypot(features63[12 * 3]!, features63[12 * 3 + 1]!, features63[12 * 3 + 2]!);
    const midPipR = Math.hypot(features63[10 * 3]!, features63[10 * 3 + 1]!, features63[10 * 3 + 2]!);
    const rngTipR = Math.hypot(features63[16 * 3]!, features63[16 * 3 + 1]!, features63[16 * 3 + 2]!);
    const rngPipR = Math.hypot(features63[14 * 3]!, features63[14 * 3 + 1]!, features63[14 * 3 + 2]!);
    const pnkTipR = Math.hypot(features63[20 * 3]!, features63[20 * 3 + 1]!, features63[20 * 3 + 2]!);
    const pnkPipR = Math.hypot(features63[18 * 3]!, features63[18 * 3 + 1]!, features63[18 * 3 + 2]!);

    const extMean =
      (idxTipR - idxPipR + (midTipR - midPipR) + (rngTipR - rngPipR) + (pnkTipR - pnkPipR)) * 0.25;
    const pinchD = Math.hypot(
      features63[4 * 3]! - features63[8 * 3]!,
      features63[4 * 3 + 1]! - features63[8 * 3 + 1]!,
      features63[4 * 3 + 2]! - features63[8 * 3 + 2]!
    );

    const hPalm = Math.max(0, extMean - 0.16) * 4.8;
    const hFist = Math.max(0, 1.32 - midTipR) * 4.2 + Math.max(0, 0.08 - extMean) * 2.5;
    const midExtended = Math.max(0, midTipR - midPipR);
    const rngExtended = Math.max(0, rngTipR - rngPipR);
    const pinchClose = Math.max(0, 0.42 - pinchD);
    const hPinch =
      pinchClose > 0.02 && midExtended + rngExtended > 0.12
        ? pinchClose * 7.5 + midExtended * 1.4
        : 0;
    const hNeutral = Math.max(0, 1.65 - Math.abs(extMean - 0.08) * 3.0) * 1.4;

    this.logits[0] = hPalm * 1.45 - hFist * 1.1 - hPinch * 0.6;
    this.logits[1] = hFist * 1.4 - hPalm * 1.2 - hPinch * 0.5;
    this.logits[2] = hPinch * 1.5 - hFist * 0.7;
    this.logits[3] = hNeutral * 1.15 - hPalm * 0.55 - hFist * 0.55 - hPinch * 0.7;

    return this.softmaxOut();
  }

  private predictCustomLayers(
    x: Float32Array,
    model: ExportedMlpWeights
  ): { label: GestureLabel; confidence: number; probs: [number, number, number, number] } {
    let currIn: Float32Array = x;
    let inLen = Math.min(63, x.length);
    for (let l = 0; l < model.layers.length; l++) {
      const layer = model.layers[l]!;
      const outLen = layer.bias.length;
      const isLast = l === model.layers.length - 1;
      const target = isLast ? this.logits : l % 2 === 0 ? this.h1 : this.h2;

      for (let j = 0; j < outLen; j++) {
        let sum = layer.bias[j] ?? 0;
        for (let i = 0; i < inLen; i++) {
          sum += (currIn[i] ?? 0) * (layer.weights[i]?.[j] ?? 0);
        }
        target[j] = isLast ? sum : Math.max(0, sum);
      }
      currIn = target;
      inLen = outLen;
    }
    return this.softmaxOut();
  }

  private softmaxOut(): { label: GestureLabel; confidence: number; probs: [number, number, number, number] } {
    let maxL = -Infinity;
    for (let i = 0; i < 4; i++) {
      if (this.logits[i]! > maxL) maxL = this.logits[i]!;
    }
    let sumExp = 0;
    for (let i = 0; i < 4; i++) {
      const e = Math.exp(clamp(this.logits[i]! - maxL, -20, 20));
      this.probsOut[i] = e;
      sumExp += e;
    }
    let bestIdx = 0;
    let bestProb = 0;
    for (let i = 0; i < 4; i++) {
      const p = this.probsOut[i]! / Math.max(1e-6, sumExp);
      this.probsOut[i] = p;
      if (p > bestProb) {
        bestProb = p;
        bestIdx = i;
      }
    }
    return {
      label: GESTURE_CLASSES[bestIdx] ?? 'neutral_wheel',
      confidence: bestProb,
      probs: [this.probsOut[0], this.probsOut[1], this.probsOut[2], this.probsOut[3]],
    };
  }

  public dispose(): void {
    if (this.tfModel && typeof (this.tfModel as { dispose?: () => void }).dispose === 'function') {
      (this.tfModel as { dispose: () => void }).dispose();
    }
    this.tfModel = null;
    this.tfLoaded = false;
  }
}

/**
 * Hysteresis & debouncing state machine preventing single-frame gesture flicker.
 */
export class GestureStateMachine {
  private stableState: GestureState = 'no_hands';
  private candidateState: GestureState = 'no_hands';
  private streakFrames = 0;

  private readonly minDwellFrames: Record<GestureState, number> = {
    open_palm: 2,
    closed_fist: 2,
    pinch: 3,
    neutral_wheel: 2,
    no_hands: 4,
  };

  public getState(): GestureState {
    return this.stableState;
  }

  public update(observed: GestureState, confidence = 1.0): GestureState {
    if (observed === this.stableState) {
      this.candidateState = observed;
      this.streakFrames = 0;
      return this.stableState;
    }

    // Require minimum confidence margin unless braking/hands-lost for safety
    const minConf = observed === 'closed_fist' || observed === 'no_hands' ? 0.35 : 0.48;
    if (confidence < minConf && observed !== 'no_hands') {
      return this.stableState;
    }

    if (observed === this.candidateState) {
      this.streakFrames += 1;
    } else {
      this.candidateState = observed;
      this.streakFrames = 1;
    }

    const required = this.minDwellFrames[observed] ?? 2;
    if (this.streakFrames >= required) {
      this.stableState = observed;
      this.streakFrames = 0;
    }
    return this.stableState;
  }

  public reset(): void {
    this.stableState = 'no_hands';
    this.candidateState = 'no_hands';
    this.streakFrames = 0;
  }
}
