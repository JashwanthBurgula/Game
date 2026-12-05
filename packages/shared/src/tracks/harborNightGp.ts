import { CompiledTrack } from './spline.js';
import type { TrackDefinition } from './types.js';

export const HARBOR_NIGHT_DEF: TrackDefinition = {
  id: 'harbor-night',
  name: 'Coastline Loop',
  subtitle: 'Harbor Night GP · Bayfront Sweeps & Cobblestone Wharf (~1040 m)',
  theme: 'harbor',
  defaultLaps: 3,
  sectors: [0.34, 0.68],
  points: [
    // Bayfront straight (ocean seawall right along left barrier!)
    { x: 0, y: 0.2, z: 86, widthM: 10.6, bankDeg: 0 },
    { x: 0, y: 0.2, z: -28, widthM: 10.6, bankDeg: 0 },
    // Fast coastal headland right sweeper
    { x: 36, y: 0.5, z: -108, widthM: 10.4, bankDeg: 3.0 },
    { x: 112, y: 0.7, z: -112, widthM: 10.2, bankDeg: 3.5 },
    // Lighthouse hairpin
    { x: 154, y: 0.8, z: -56, widthM: 9.8, bankDeg: 2.5 },
    { x: 120, y: 0.5, z: -18, widthM: 9.8, bankDeg: 1.5 },
    // Cobblestone wharf chicane & marina return
    { x: 60, y: 0.4, z: -20, widthM: 9.6, bankDeg: -1.5 },
    { x: 48, y: 0.3, z: 30, widthM: 9.6, bankDeg: 2.0 },
    { x: 114, y: 0.4, z: 50, widthM: 10.0, bankDeg: 2.5 },
    { x: 126, y: 0.3, z: 112, widthM: 10.2, bankDeg: 3.0 },
    { x: 46, y: 0.2, z: 138, widthM: 10.2, bankDeg: 2.0 },
    { x: -8, y: 0.2, z: 120, widthM: 10.6, bankDeg: 1.0 },
  ],
  kerbs: [
    { startFrac: 0.14, endFrac: 0.24, side: 'right', widthM: 1.0 },
    { startFrac: 0.32, endFrac: 0.40, side: 'right', widthM: 1.0 },
    { startFrac: 0.48, endFrac: 0.56, side: 'left', widthM: 0.95 },
    { startFrac: 0.60, endFrac: 0.68, side: 'right', widthM: 0.95 },
    { startFrac: 0.76, endFrac: 0.88, side: 'right', widthM: 1.05 },
  ],
  surfaceZones: [
    { startFrac: 0.49, endFrac: 0.59, surface: 'cobblestone' },
    { startFrac: 0.72, endFrac: 0.77, surface: 'wet_asphalt' },
  ],
};

export const HARBOR_NIGHT = new CompiledTrack(HARBOR_NIGHT_DEF, 640);
