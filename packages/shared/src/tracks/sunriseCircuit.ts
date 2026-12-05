import { CompiledTrack } from './spline.js';
import type { TrackDefinition } from './types.js';

export const SUNRISE_CIRCUIT_DEF: TrackDefinition = {
  id: 'sunrise-circuit',
  name: 'Sunrise Circuit',
  subtitle: 'The Grand Prix · ~920 m Outdoor GP Club Track',
  theme: 'sunrise',
  defaultLaps: 3,
  sectors: [0.33, 0.67],
  points: [
    // Start/Finish Main Straight (flowing -Z)
    { x: 0, y: 0.0, z: 75, widthM: 10.5, bankDeg: 0 },
    { x: 0, y: 0.0, z: 0, widthM: 10.5, bankDeg: 0 },
    { x: 0, y: 0.2, z: -85, widthM: 10.5, bankDeg: 0 },
    // T1 Fast Right Sweeper
    { x: 35, y: 0.6, z: -155, widthM: 11.0, bankDeg: 3.0 },
    { x: 105, y: 1.0, z: -165, widthM: 10.5, bankDeg: 3.5 },
    // T2 Braking Hairpin Right -> South
    { x: 158, y: 0.8, z: -115, widthM: 10.0, bankDeg: 2.0 },
    { x: 132, y: 0.4, z: -58, widthM: 9.8, bankDeg: 1.5 },
    // T3-T4 Technical Chicane / Esses
    { x: 75, y: 0.2, z: -65, widthM: 9.5, bankDeg: -1.5 },
    { x: 52, y: 0.5, z: -15, widthM: 9.5, bankDeg: 2.0 },
    { x: 102, y: 0.8, z: 32, widthM: 10.0, bankDeg: 2.5 },
    // T5 Double-Apex Sweeper Bowl
    { x: 125, y: 0.5, z: 98, widthM: 10.5, bankDeg: 3.0 },
    { x: 65, y: 0.2, z: 138, widthM: 10.2, bankDeg: 2.0 },
    // T6 Final Hairpin onto Main Straight
    { x: 10, y: 0.0, z: 128, widthM: 10.2, bankDeg: 1.5 },
  ],
  kerbs: [
    // T1 apex & exit
    { startFrac: 0.17, endFrac: 0.25, side: 'right', widthM: 1.0 },
    { startFrac: 0.25, endFrac: 0.30, side: 'left', widthM: 1.0 },
    // T2 hairpin apex & exit
    { startFrac: 0.32, endFrac: 0.40, side: 'right', widthM: 0.95 },
    { startFrac: 0.41, endFrac: 0.45, side: 'left', widthM: 0.95 },
    // T3-T4 chicane kerbs
    { startFrac: 0.49, endFrac: 0.56, side: 'left', widthM: 0.9 },
    { startFrac: 0.57, endFrac: 0.64, side: 'right', widthM: 0.9 },
    // T5 bowl apex
    { startFrac: 0.69, endFrac: 0.78, side: 'right', widthM: 1.0 },
    // T6 final turn apex & exit
    { startFrac: 0.82, endFrac: 0.90, side: 'right', widthM: 1.0 },
    { startFrac: 0.91, endFrac: 0.95, side: 'left', widthM: 1.0 },
  ],
  surfaceZones: [],
};

export const SUNRISE_CIRCUIT = new CompiledTrack(SUNRISE_CIRCUIT_DEF, 640);
