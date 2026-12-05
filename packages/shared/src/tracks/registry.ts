import type { CompiledTrack } from './spline.js';
import { SUNRISE_CIRCUIT } from './sunriseCircuit.js';
import { NEON_WAREHOUSE } from './neonWarehouse.js';
import { HARBOR_NIGHT } from './harborNightGp.js';
import { RIDGELINE_RUN } from './ridgelineRun.js';

export type TrackId = 'sunrise-circuit' | 'neon-warehouse' | 'harbor-night' | 'ridgeline-run';

export const TRACK_IDS: TrackId[] = [
  'sunrise-circuit',
  'neon-warehouse',
  'harbor-night',
  'ridgeline-run',
];

export const TRACKS_BY_ID: Record<TrackId, CompiledTrack> = {
  'sunrise-circuit': SUNRISE_CIRCUIT,
  'neon-warehouse': NEON_WAREHOUSE,
  'harbor-night': HARBOR_NIGHT,
  'ridgeline-run': RIDGELINE_RUN,
};

export const TRACK_LIST: CompiledTrack[] = TRACK_IDS.map((id) => TRACKS_BY_ID[id]);

export function getTrackById(id: string): CompiledTrack {
  if (id in TRACKS_BY_ID) {
    return TRACKS_BY_ID[id as TrackId];
  }
  return SUNRISE_CIRCUIT;
}
