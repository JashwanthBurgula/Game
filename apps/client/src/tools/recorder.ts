import type { GestureLabel, LandmarkPoint } from '../input/controls.js';
import { extractHandFeatures } from '../vision/classifier.js';

export type LightingCondition = 'daylight' | 'indoor_warm' | 'low_light' | 'backlit';
export type HandSizeTag = 'small' | 'medium' | 'large';
export type CameraHeightTag = 'eye_level' | 'low_laptop' | 'high_desk';

export interface DatasetConditionMeta {
  lighting: LightingCondition;
  skinToneGroup: string;
  handSize: HandSizeTag;
  cameraHeight: CameraHeightTag;
  dominantHand: 'right' | 'left';
  participantId: string;
}

export interface RecordedGestureSample {
  timestampMs: number;
  label: GestureLabel;
  handSide: 'left' | 'right';
  features63: number[];
  meta: DatasetConditionMeta;
}

export const DEFAULT_CONDITION_META: DatasetConditionMeta = {
  lighting: 'indoor_warm',
  skinToneGroup: 'medium',
  handSize: 'medium',
  cameraHeight: 'eye_level',
  dominantHand: 'right',
  participantId: 'p01',
};

/**
 * In-app gesture dataset collector recording 63-D wrist-normalized landmark vectors
 * and environmental/demographic metadata for Colab MLP training & ablation reporting.
 */
export class GestureDatasetRecorder {
  private samples: RecordedGestureSample[] = [];
  private activeLabel: GestureLabel | null = null;
  private meta: DatasetConditionMeta = { ...DEFAULT_CONDITION_META };
  private readonly featScratch = new Float32Array(63);

  public setMeta(next: Partial<DatasetConditionMeta>): void {
    this.meta = { ...this.meta, ...next };
  }

  public getMeta(): DatasetConditionMeta {
    return { ...this.meta };
  }

  public setRecordingLabel(label: GestureLabel | null): void {
    this.activeLabel = label;
  }

  public getRecordingLabel(): GestureLabel | null {
    return this.activeLabel;
  }

  public recordFrame(hands: readonly LandmarkPoint[][]): void {
    if (!this.activeLabel || hands.length === 0) return;
    const now = Date.now();
    for (let hIdx = 0; hIdx < hands.length; hIdx++) {
      const hand = hands[hIdx]!;
      if (hand.length < 21) continue;
      const isLeftSide = hIdx === 0 && (hand[0]?.x ?? 0.5) < 0.5;
      extractHandFeatures(hand, this.featScratch, isLeftSide);
      this.samples.push({
        timestampMs: now,
        label: this.activeLabel,
        handSide: isLeftSide ? 'left' : 'right',
        features63: Array.from(this.featScratch, (v) => Number(v.toFixed(5))),
        meta: { ...this.meta },
      });
    }
  }

  public getCounts(): Record<GestureLabel, number> & { total: number } {
    const counts: Record<GestureLabel, number> & { total: number } = {
      open_palm: 0,
      closed_fist: 0,
      pinch: 0,
      neutral_wheel: 0,
      total: this.samples.length,
    };
    for (const s of this.samples) {
      counts[s.label] += 1;
    }
    return counts;
  }

  public clear(): void {
    this.samples = [];
  }

  public exportJsonl(): string {
    return this.samples.map((s) => JSON.stringify(s)).join('\n');
  }

  public downloadJsonl(filename = `apex-kart-gestures-${Date.now()}.jsonl`): void {
    if (this.samples.length === 0) return;
    const blob = new Blob([this.exportJsonl()], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
}
