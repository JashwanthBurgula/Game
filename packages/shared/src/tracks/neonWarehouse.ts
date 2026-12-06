import { CompiledTrack } from './spline.js';
import type { TrackDefinition } from './types.js';

export const NEON_WAREHOUSE_DEF: TrackDefinition = {
  id: 'neon-warehouse',
  name: 'Neon Warehouse',
  subtitle: 'The Technical Maze · Figure-8 Overpass Indoor Arena (~640 m)',
  theme: 'warehouse',
  defaultLaps: 4,
  sectors: [0.32, 0.66],
  points: [
    // Start/finish straight heading -Z directly beneath the overhead bridge
    { x: 0, y: 0.0, z: 68, widthM: 9.8, bankDeg: 0 },
    { x: 0, y: 0.0, z: 24, widthM: 9.6, bankDeg: 0 },
    { x: 0, y: 0.0, z: -28, widthM: 9.6, bankDeg: 0 },
    // North-west banked indoor bowl leading onto the bridge ramp
    { x: -24, y: 0.2, z: -68, widthM: 9.4, bankDeg: -3.5 },
    { x: -70, y: 1.0, z: -50, widthM: 9.4, bankDeg: -4.5 },
    { x: -68, y: 2.3, z: -6, widthM: 9.2, bankDeg: 0 },
    // Elevated Figure-8 Overpass crossing z=0 along +X (3.9 m deck height)
    { x: -32, y: 3.7, z: 0, widthM: 9.0, bankDeg: 0 },
    { x: 0, y: 3.9, z: 0, widthM: 9.0, bankDeg: 0 },
    { x: 32, y: 3.7, z: 0, widthM: 9.0, bankDeg: 0 },
    // East descent into Technical Maze chicanes
    { x: 72, y: 1.8, z: 6, widthM: 9.2, bankDeg: 0 },
    { x: 78, y: 0.2, z: 52, widthM: 9.4, bankDeg: 3.0 },
    { x: 46, y: 0.0, z: 46, widthM: 9.2, bankDeg: -2.0 },
    { x: 42, y: 0.0, z: 86, widthM: 9.4, bankDeg: 2.5 },
    { x: 8, y: 0.0, z: 96, widthM: 9.6, bankDeg: 1.0 },
  ],
  kerbs: [
    { startFrac: 0.19, endFrac: 0.29, side: 'left', widthM: 0.9 },
    { startFrac: 0.62, endFrac: 0.72, side: 'right', widthM: 0.9 },
    { startFrac: 0.74, endFrac: 0.82, side: 'left', widthM: 0.85 },
    { startFrac: 0.84, endFrac: 0.94, side: 'right', widthM: 0.95 },
  ],
  surfaceZones: [
    { startFrac: 0.66, endFrac: 0.76, surface: 'painted_line' },
  ],
};

export const NEON_WAREHOUSE = new CompiledTrack(NEON_WAREHOUSE_DEF, 360);
