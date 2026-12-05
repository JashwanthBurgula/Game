import { CompiledTrack } from './spline.js';
import type { TrackDefinition } from './types.js';

export const SUNRISE_CIRCUIT_DEF: TrackDefinition = {
  id: 'sunrise-circuit',
  name: 'Sunrise Circuit',
  subtitle: 'Grand Prix Karting Complex · ~850 m Technical GP Loop',
  theme: 'sunrise',
  defaultLaps: 3,
  sectors: [0.33, 0.67],
  points: [
    // Start/Finish Main Straight (facing -Z toward Turn 1)
    { x: 0, y: 0.0, z: 72, widthM: 11.0, bankDeg: 0 },
    { x: 0, y: 0.1, z: -24, widthM: 11.0, bankDeg: 0 },
    // T1 Fast Right Sweeper (clearly visible from the start grid)
    { x: 32, y: 0.6, z: -96, widthM: 10.8, bankDeg: 3.0 },
    { x: 96, y: 0.9, z: -102, widthM: 10.4, bankDeg: 3.5 },
    // T2 Braking Hairpin Right -> Infield Switchbacks
    { x: 132, y: 0.7, z: -54, widthM: 10.0, bankDeg: 2.0 },
    { x: 92, y: 0.3, z: -30, widthM: 9.8, bankDeg: 1.5 },
    // T3-T4 Technical Infield S-Curves
    { x: 52, y: 0.2, z: -40, widthM: 9.6, bankDeg: -2.0 },
    { x: 44, y: 0.4, z: 4, widthM: 9.6, bankDeg: 2.0 },
    { x: 90, y: 0.8, z: 22, widthM: 9.8, bankDeg: 2.5 },
    { x: 126, y: 0.5, z: 60, widthM: 10.2, bankDeg: 2.5 },
    // T5 Double-Apex Sweeper Bowl
    { x: 118, y: 0.3, z: 124, widthM: 10.6, bankDeg: 3.0 },
    { x: 52, y: 0.1, z: 146, widthM: 10.4, bankDeg: 2.0 },
    // T6 Final Hairpin onto Main Straight
    { x: -8, y: 0.0, z: 130, widthM: 10.4, bankDeg: 1.5 },
    { x: -10, y: 0.0, z: 100, widthM: 10.8, bankDeg: 0.5 },
  ],
  kerbs: [
    // T1 apex & exit
    { startFrac: 0.14, endFrac: 0.22, side: 'right', widthM: 1.05 },
    { startFrac: 0.23, endFrac: 0.28, side: 'left', widthM: 1.0 },
    // T2 hairpin
    { startFrac: 0.30, endFrac: 0.38, side: 'right', widthM: 1.0 },
    { startFrac: 0.39, endFrac: 0.44, side: 'left', widthM: 0.95 },
    // T3-T4 infield S-curves
    { startFrac: 0.46, endFrac: 0.53, side: 'left', widthM: 0.95 },
    { startFrac: 0.55, endFrac: 0.62, side: 'right', widthM: 0.95 },
    { startFrac: 0.63, endFrac: 0.68, side: 'left', widthM: 0.95 },
    // T5 bowl
    { startFrac: 0.70, endFrac: 0.80, side: 'right', widthM: 1.05 },
    // T6 final bend
    { startFrac: 0.84, endFrac: 0.92, side: 'right', widthM: 1.05 },
    { startFrac: 0.92, endFrac: 0.96, side: 'left', widthM: 1.0 },
  ],
  surfaceZones: [],
};

export const SUNRISE_CIRCUIT = new CompiledTrack(SUNRISE_CIRCUIT_DEF, 640);
