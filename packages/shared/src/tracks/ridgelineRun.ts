import { CompiledTrack } from './spline.js';
import type { TrackDefinition } from './types.js';

export const RIDGELINE_RUN_DEF: TrackDefinition = {
  id: 'ridgeline-run',
  name: 'The Woodlands',
  subtitle: 'Ridgeline Forest Park · Elevation Crests & Cambered S-Bends (~920 m)',
  theme: 'ridgeline',
  defaultLaps: 3,
  sectors: [0.33, 0.67],
  points: [
    // Valley floor straight
    { x: 0, y: 0.0, z: 92, widthM: 10.4, bankDeg: 0 },
    { x: 0, y: 0.4, z: -26, widthM: 10.4, bankDeg: 0.5 },
    // Steep climb to Timberline Crest (+5.4 m)
    { x: 38, y: 3.0, z: -112, widthM: 10.2, bankDeg: 3.5 },
    { x: 114, y: 5.4, z: -122, widthM: 10.0, bankDeg: 4.5 },
    // Fast downhill compression through forest pines
    { x: 158, y: 3.0, z: -72, widthM: 9.8, bankDeg: 3.0 },
    { x: 112, y: 0.6, z: -32, widthM: 9.6, bankDeg: -3.0 },
    { x: 52, y: -1.6, z: -22, widthM: 9.6, bankDeg: -4.0 },
    // Creek valley hairpin & cambered climb
    { x: 62, y: 0.2, z: 36, widthM: 9.8, bankDeg: 3.5 },
    { x: 142, y: 2.4, z: 54, widthM: 10.0, bankDeg: 4.0 },
    { x: 162, y: 3.6, z: 120, widthM: 10.2, bankDeg: 4.5 },
    { x: 86, y: 1.8, z: 156, widthM: 10.2, bankDeg: 3.0 },
    { x: 8, y: 0.2, z: 136, widthM: 10.4, bankDeg: 1.5 },
  ],
  kerbs: [
    { startFrac: 0.14, endFrac: 0.24, side: 'right', widthM: 1.0 },
    { startFrac: 0.30, endFrac: 0.38, side: 'right', widthM: 1.0 },
    { startFrac: 0.44, endFrac: 0.54, side: 'left', widthM: 1.0 },
    { startFrac: 0.62, endFrac: 0.72, side: 'right', widthM: 1.0 },
    { startFrac: 0.78, endFrac: 0.90, side: 'right', widthM: 1.05 },
  ],
  surfaceZones: [],
};

export const RIDGELINE_RUN = new CompiledTrack(RIDGELINE_RUN_DEF, 360);
