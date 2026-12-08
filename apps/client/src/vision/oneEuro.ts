import type { FilterPreset } from '../input/controls.js';

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export const FILTER_PRESETS: Record<FilterPreset, OneEuroParams> = {
  // Fast response with steady center stability at 30 Hz CV input
  balanced: { minCutoff: 1.35, beta: 0.055, dCutoff: 1.0 },
  // Extra damping for shaky setups or fatigue
  smooth: { minCutoff: 0.75, beta: 0.025, dCutoff: 1.0 },
  // Raw pass-through used in A/B ablation studies
  unfiltered: { minCutoff: 999, beta: 0, dCutoff: 1.0 },
};

function alphaFromCutoff(cutoffHz: number, dt: number): number {
  const tau = 1.0 / (2.0 * Math.PI * Math.max(0.01, cutoffHz));
  return 1.0 / (1.0 + tau / Math.max(1e-4, dt));
}

/**
 * Zero-allocation 1D One Euro Filter (Casiez et al., CHI 2012).
 * Adapts cutoff frequency from signal derivative: smooth at rest, crisp on fast turns.
 */
export class OneEuroFilter {
  public minCutoff: number;
  public beta: number;
  public dCutoff: number;

  private initialized = false;
  private xHat = 0;
  private dxHat = 0;

  constructor(params: OneEuroParams = FILTER_PRESETS.balanced) {
    this.minCutoff = params.minCutoff;
    this.beta = params.beta;
    this.dCutoff = params.dCutoff;
  }

  public setParams(params: OneEuroParams): void {
    this.minCutoff = params.minCutoff;
    this.beta = params.beta;
    this.dCutoff = params.dCutoff;
  }

  public reset(initialValue = 0): void {
    this.initialized = initialValue !== 0;
    this.xHat = initialValue;
    this.dxHat = 0;
  }

  public filter(x: number, dt: number): number {
    if (this.minCutoff >= 500) {
      this.xHat = x;
      this.dxHat = 0;
      this.initialized = true;
      return x;
    }
    if (!this.initialized) {
      this.initialized = true;
      this.xHat = x;
      this.dxHat = 0;
      return x;
    }

    const safeDt = Math.max(1 / 240, Math.min(0.25, dt));
    const dx = (x - this.xHat) / safeDt;
    const aD = alphaFromCutoff(this.dCutoff, safeDt);
    this.dxHat = aD * dx + (1 - aD) * this.dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dxHat);
    const aX = alphaFromCutoff(cutoff, safeDt);
    this.xHat = aX * x + (1 - aX) * this.xHat;
    return this.xHat;
  }
}
