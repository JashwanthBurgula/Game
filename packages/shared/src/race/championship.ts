import type { TrackId } from '../tracks/registry.js';

export const CHAMPIONSHIP_TRACK_ORDER: TrackId[] = [
  'sunrise-circuit',
  'neon-warehouse',
  'harbor-night',
  'ridgeline-run',
];

export const CHAMPIONSHIP_POINTS = [10, 6, 4, 2] as const;

export interface RacerProgressEntry {
  id: string;
  name: string;
  isPlayer: boolean;
  kartId: string;
  lapNumber: number; // 1-based current lap
  progressFrac: number; // 0..1 within current lap
  hasStartedLap?: boolean;
  raceStarted: boolean;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export interface RankedRacer extends RacerProgressEntry {
  place: number; // 1-based
  pointsAwarded: number;
}

export function computeProgressScore(entry: RacerProgressEntry): number {
  if (entry.finished && entry.finishTimeMs !== null) {
    // Finished racers always rank ahead of active racers; smaller finishTimeMs ranks higher
    return 10000 - entry.finishTimeMs * 0.0001;
  }
  const stillBehindStartLine =
    entry.lapNumber === 1 &&
    entry.progressFrac > 0.85 &&
    (entry.hasStartedLap === false || !entry.raceStarted);
  const adjustedFrac = stillBehindStartLine ? entry.progressFrac - 1 : entry.progressFrac;
  return entry.lapNumber - 1 + adjustedFrac;
}

export function rankRacers(entries: RacerProgressEntry[]): RankedRacer[] {
  const sorted = [...entries].sort((a, b) => computeProgressScore(b) - computeProgressScore(a));
  return sorted.map((entry, idx) => ({
    ...entry,
    place: idx + 1,
    pointsAwarded: CHAMPIONSHIP_POINTS[idx] ?? 0,
  }));
}
