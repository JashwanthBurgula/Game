export interface ResearchRow {
  tMs: number;
  source: string;
  gameFps: number;
  cvFps: number;
  inferMs: number;
  totalLatencyMs: number;
  rawSteer: number;
  filteredSteer: number;
  throttle: number;
  brake: number;
  speedKmh: number;
  offTrack: boolean;
  ruleMatchMlp: boolean;
}

export interface LatencySummary {
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgInferMs: number;
  rawSteerJitterRms: number;
  filteredSteerJitterRms: number;
  jitterReductionPct: number;
  ruleMlpAgreementPct: number;
  sampleCount: number;
}

/**
 * Tracks live frame-to-action latency, filtered vs unfiltered steering jitter RMS,
 * and exports structured CSV logs for user-study & ablation analysis.
 */
export class CvMetricsTracker {
  private readonly rows: ResearchRow[] = [];
  private readonly latencyRing = new Float32Array(120);
  private readonly inferRing = new Float32Array(120);
  private ringIdx = 0;
  private ringCount = 0;

  private prevRawSteer = 0;
  private prevFilteredSteer = 0;
  private rawDiffSqSum = 0;
  private filtDiffSqSum = 0;
  private jitterSamples = 0;
  private agreeCount = 0;

  public pushSample(row: ResearchRow): void {
    this.latencyRing[this.ringIdx] = row.totalLatencyMs;
    this.inferRing[this.ringIdx] = row.inferMs;
    this.ringIdx = (this.ringIdx + 1) % this.latencyRing.length;
    if (this.ringCount < this.latencyRing.length) this.ringCount += 1;

    if (this.jitterSamples > 0) {
      const dRaw = row.rawSteer - this.prevRawSteer;
      const dFilt = row.filteredSteer - this.prevFilteredSteer;
      this.rawDiffSqSum += dRaw * dRaw;
      this.filtDiffSqSum += dFilt * dFilt;
    }
    this.prevRawSteer = row.rawSteer;
    this.prevFilteredSteer = row.filteredSteer;
    this.jitterSamples += 1;
    if (row.ruleMatchMlp) this.agreeCount += 1;

    this.rows.push(row);
    if (this.rows.length > 7200) {
      this.rows.shift();
    }
  }

  public getSummary(): LatencySummary {
    if (this.ringCount === 0) {
      return {
        avgLatencyMs: 0,
        p95LatencyMs: 0,
        avgInferMs: 0,
        rawSteerJitterRms: 0,
        filteredSteerJitterRms: 0,
        jitterReductionPct: 0,
        ruleMlpAgreementPct: 100,
        sampleCount: 0,
      };
    }

    const lats: number[] = [];
    let inferSum = 0;
    let latSum = 0;
    for (let i = 0; i < this.ringCount; i++) {
      const l = this.latencyRing[i]!;
      lats.push(l);
      latSum += l;
      inferSum += this.inferRing[i]!;
    }
    lats.sort((a, b) => a - b);
    const p95Idx = Math.min(lats.length - 1, Math.floor(lats.length * 0.95));

    const denom = Math.max(1, this.jitterSamples - 1);
    const rawRms = Math.sqrt(this.rawDiffSqSum / denom);
    const filtRms = Math.sqrt(this.filtDiffSqSum / denom);
    const reduction = rawRms > 1e-5 ? Math.max(0, (1 - filtRms / rawRms) * 100) : 0;

    return {
      avgLatencyMs: latSum / this.ringCount,
      p95LatencyMs: lats[p95Idx] ?? 0,
      avgInferMs: inferSum / this.ringCount,
      rawSteerJitterRms: rawRms,
      filteredSteerJitterRms: filtRms,
      jitterReductionPct: reduction,
      ruleMlpAgreementPct: this.jitterSamples > 0 ? (this.agreeCount / this.jitterSamples) * 100 : 100,
      sampleCount: this.rows.length,
    };
  }

  public reset(): void {
    this.rows.length = 0;
    this.ringIdx = 0;
    this.ringCount = 0;
    this.rawDiffSqSum = 0;
    this.filtDiffSqSum = 0;
    this.jitterSamples = 0;
    this.agreeCount = 0;
  }

  public exportCsv(): string {
    const header =
      'tMs,source,gameFps,cvFps,inferMs,totalLatencyMs,rawSteer,filteredSteer,throttle,brake,speedKmh,offTrack,ruleMatchMlp';
    const lines = this.rows.map(
      (r) =>
        `${r.tMs.toFixed(1)},${r.source},${r.gameFps.toFixed(1)},${r.cvFps.toFixed(1)},${r.inferMs.toFixed(2)},${r.totalLatencyMs.toFixed(2)},${r.rawSteer.toFixed(4)},${r.filteredSteer.toFixed(4)},${r.throttle.toFixed(3)},${r.brake.toFixed(3)},${r.speedKmh.toFixed(2)},${r.offTrack ? 1 : 0},${r.ruleMatchMlp ? 1 : 0}`
    );
    return [header, ...lines].join('\n');
  }

  public downloadCsv(filename = `apex-kart-cv-study-${Date.now()}.csv`): void {
    if (this.rows.length === 0) return;
    const blob = new Blob([this.exportCsv()], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
}
