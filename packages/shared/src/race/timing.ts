import type { CompiledTrack } from '../tracks/spline.js';

export type SectorStatus = 'none' | 'purple' | 'green' | 'yellow';

export interface LapTimingState {
  lapNumber: number; // 1-based while racing
  currentLapMs: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  sectorTimesMs: [number | null, number | null, number | null];
  bestSectorTimesMs: [number | null, number | null, number | null];
  sectorColors: [SectorStatus, SectorStatus, SectorStatus];
  liveDeltaMs: number | null; // negative = faster than best lap
  currentSector: 1 | 2 | 3;
  lapValid: boolean;
  hasStartedLap: boolean;
  progressFrac: number;
  lastSFrac: number;
}

interface SampledProgressPoint {
  sMeters: number;
  elapsedMs: number;
}

export class RaceLapTimer {
  public state: LapTimingState = {
    lapNumber: 1,
    currentLapMs: 0,
    lastLapMs: null,
    bestLapMs: null,
    sectorTimesMs: [null, null, null],
    bestSectorTimesMs: [null, null, null],
    sectorColors: ['none', 'none', 'none'],
    liveDeltaMs: null,
    currentSector: 1,
    lapValid: true,
    hasStartedLap: false,
    progressFrac: 0,
    lastSFrac: 0.99,
  };

  private sectorMask = 0; // bit 1 = passed S1, bit 2 = passed S2
  private lapStartSimMs = 0;
  private sectorStartSimMs = 0;
  private currentLapProfile: SampledProgressPoint[] = [];
  private bestLapProfile: SampledProgressPoint[] = [];
  private simTimeMs = 0;
  private initializedPos = false;
  private offTrackAccumMs = 0;

  constructor(private readonly track: CompiledTrack) {}

  public reset(initialSFrac = 0.99): void {
    this.state = {
      lapNumber: 1,
      currentLapMs: 0,
      lastLapMs: null,
      bestLapMs: null,
      sectorTimesMs: [null, null, null],
      bestSectorTimesMs: [null, null, null],
      sectorColors: ['none', 'none', 'none'],
      liveDeltaMs: null,
      currentSector: 1,
      lapValid: true,
      hasStartedLap: initialSFrac < 0.85,
      progressFrac: initialSFrac,
      lastSFrac: initialSFrac,
    };
    this.sectorMask = 0;
    this.lapStartSimMs = 0;
    this.sectorStartSimMs = 0;
    this.currentLapProfile = [];
    this.bestLapProfile = [];
    this.simTimeMs = 0;
    this.initializedPos = false;
    this.offTrackAccumMs = 0;
  }

  public update(
    x: number,
    z: number,
    dtS: number,
    onCompletedLap?: (lapMs: number, valid: boolean) => void,
    yHint?: number
  ): void {
    const dtMs = dtS * 1000;
    this.simTimeMs += dtMs;
    const proj = this.track.projectPoint(x, z, yHint);

    if (!this.initializedPos) {
      this.initializedPos = true;
      this.state.lastSFrac = proj.sFrac;
      this.state.progressFrac = proj.sFrac;
      this.state.hasStartedLap = proj.sFrac < 0.85;
      // Starting just behind finish line -> wait until crossing finish line to begin Lap 1 timer
      this.lapStartSimMs = this.simTimeMs;
      this.sectorStartSimMs = this.simTimeMs;
      return;
    }

    const prevFrac = this.state.lastSFrac;
    const currFrac = proj.sFrac;
    this.state.lastSFrac = currFrac;
    this.state.progressFrac = currFrac;

    // Handle reversing or being bumped back behind the start line before S1 on Lap 1
    if (this.state.lapNumber === 1 && this.sectorMask === 0 && prevFrac < 0.15 && currFrac > 0.85) {
      this.state.hasStartedLap = false;
    }

    // Corner-cut check: sustained deep off-track (> 2.5 m past track edge for > 0.45 s) invalidates lap
    const halfW = proj.widthM * 0.5;
    if (Math.abs(proj.lateralOffsetM) > halfW + 2.5) {
      this.offTrackAccumMs += dtMs;
      if (this.offTrackAccumMs > 450) {
        this.state.lapValid = false;
      }
    } else {
      this.offTrackAccumMs = Math.max(0, this.offTrackAccumMs - dtMs * 0.5);
    }

    const [s1Frac, s2Frac] = this.track.def.sectors;

    // Detect Finish/Start line wrap-around crossing (prevFrac > 0.85 && currFrac < 0.15)
    if (prevFrac > 0.85 && currFrac < 0.15) {
      this.state.hasStartedLap = true;
      const denom = 1 - prevFrac + currFrac;
      const crossAlpha = denom > 1e-5 ? (1 - prevFrac) / denom : 0.5;
      const crossSimMs = this.simTimeMs - dtMs + crossAlpha * dtMs;

      if (this.sectorMask === 3) {
        // Completed full valid-sequence lap!
        const s3Ms = crossSimMs - this.sectorStartSimMs;
        const lapMs = crossSimMs - this.lapStartSimMs;
        this.recordSector(2, s3Ms);
        this.state.lastLapMs = lapMs;

        if (this.state.lapValid && (this.state.bestLapMs === null || lapMs < this.state.bestLapMs)) {
          this.state.bestLapMs = lapMs;
          this.bestLapProfile = [...this.currentLapProfile, { sMeters: this.track.totalLengthM, elapsedMs: lapMs }];
        }

        onCompletedLap?.(lapMs, this.state.lapValid);
        this.state.lapNumber += 1;
      }

      // Start fresh lap
      this.lapStartSimMs = crossSimMs;
      this.sectorStartSimMs = crossSimMs;
      this.sectorMask = 0;
      this.state.currentSector = 1;
      this.state.lapValid = true;
      this.state.sectorTimesMs = [null, null, null];
      this.state.sectorColors = ['none', 'none', 'none'];
      this.currentLapProfile = [{ sMeters: 0, elapsedMs: 0 }];
      this.offTrackAccumMs = 0;
    }

    // Sector 1 crossing
    if (prevFrac < s1Frac && currFrac >= s1Frac && (this.sectorMask & 1) === 0) {
      this.state.hasStartedLap = true;
      const alpha = (s1Frac - prevFrac) / Math.max(1e-5, currFrac - prevFrac);
      const crossSimMs = this.simTimeMs - dtMs + alpha * dtMs;
      this.recordSector(0, crossSimMs - this.sectorStartSimMs);
      this.sectorStartSimMs = crossSimMs;
      this.sectorMask |= 1;
      this.state.currentSector = 2;
    }

    // Sector 2 crossing
    if (prevFrac < s2Frac && currFrac >= s2Frac && (this.sectorMask & 1) === 1 && (this.sectorMask & 2) === 0) {
      const alpha = (s2Frac - prevFrac) / Math.max(1e-5, currFrac - prevFrac);
      const crossSimMs = this.simTimeMs - dtMs + alpha * dtMs;
      this.recordSector(1, crossSimMs - this.sectorStartSimMs);
      this.sectorStartSimMs = crossSimMs;
      this.sectorMask |= 2;
      this.state.currentSector = 3;
    }

    const elapsedLapMs = Math.max(0, this.simTimeMs - this.lapStartSimMs);
    this.state.currentLapMs = elapsedLapMs;

    // Record sparse profile for live delta computation
    const lastProf = this.currentLapProfile[this.currentLapProfile.length - 1];
    if (!lastProf || proj.sMeters - lastProf.sMeters >= 3.0) {
      if (proj.sMeters < this.track.totalLengthM * 0.96 || this.sectorMask >= 1) {
        this.currentLapProfile.push({ sMeters: proj.sMeters, elapsedMs: elapsedLapMs });
      }
    }

    if (this.bestLapProfile.length > 4 && (this.sectorMask > 0 || proj.sFrac < 0.85)) {
      const refMs = this.lookupBestTimeAtS(proj.sMeters);
      if (refMs !== null) {
        this.state.liveDeltaMs = elapsedLapMs - refMs;
      }
    } else {
      this.state.liveDeltaMs = null;
    }
  }

  private recordSector(idx: 0 | 1 | 2, sectorMs: number): void {
    this.state.sectorTimesMs[idx] = sectorMs;
    const prevBest = this.state.bestSectorTimesMs[idx];
    if (!this.state.lapValid) {
      this.state.sectorColors[idx] = 'yellow';
      return;
    }
    if (prevBest === null || sectorMs < prevBest) {
      this.state.bestSectorTimesMs[idx] = sectorMs;
      this.state.sectorColors[idx] = 'purple';
    } else if (sectorMs <= prevBest * 1.015) {
      this.state.sectorColors[idx] = 'green';
    } else {
      this.state.sectorColors[idx] = 'yellow';
    }
  }

  private lookupBestTimeAtS(sMeters: number): number | null {
    const prof = this.bestLapProfile;
    if (prof.length < 2) return null;
    for (let i = 1; i < prof.length; i++) {
      const a = prof[i - 1]!;
      const b = prof[i]!;
      if (sMeters <= b.sMeters) {
        const span = Math.max(1e-4, b.sMeters - a.sMeters);
        const t = (sMeters - a.sMeters) / span;
        return a.elapsedMs + (b.elapsedMs - a.elapsedMs) * t;
      }
    }
    return null;
  }
}

export function formatLapTimeMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--:--.---';
  const totalMs = Math.max(0, Math.round(ms));
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${mins}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}
