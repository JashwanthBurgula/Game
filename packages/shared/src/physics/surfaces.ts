export type SurfaceType =
  | 'asphalt'
  | 'painted_line'
  | 'kerb'
  | 'wet_asphalt'
  | 'cobblestone'
  | 'puddle'
  | 'grass'
  | 'gravel';

export interface SurfaceProperties {
  id: SurfaceType;
  label: string;
  gripMultiplier: number;
  rollingResistance: number;
  bumpAmplitudeM: number;
  bumpFrequencyHz: number;
}

export const SURFACE_TABLE: Record<SurfaceType, SurfaceProperties> = {
  asphalt: {
    id: 'asphalt',
    label: 'Dry Asphalt',
    gripMultiplier: 1.0,
    rollingResistance: 0.015,
    bumpAmplitudeM: 0.001,
    bumpFrequencyHz: 18,
  },
  painted_line: {
    id: 'painted_line',
    label: 'Painted Line',
    gripMultiplier: 0.88,
    rollingResistance: 0.014,
    bumpAmplitudeM: 0.001,
    bumpFrequencyHz: 20,
  },
  kerb: {
    id: 'kerb',
    label: 'Kerb',
    gripMultiplier: 0.92,
    rollingResistance: 0.022,
    bumpAmplitudeM: 0.016,
    bumpFrequencyHz: 24,
  },
  wet_asphalt: {
    id: 'wet_asphalt',
    label: 'Wet Asphalt',
    gripMultiplier: 0.48,
    rollingResistance: 0.020,
    bumpAmplitudeM: 0.0015,
    bumpFrequencyHz: 18,
  },
  cobblestone: {
    id: 'cobblestone',
    label: 'Cobblestone',
    gripMultiplier: 0.78,
    rollingResistance: 0.028,
    bumpAmplitudeM: 0.012,
    bumpFrequencyHz: 32,
  },
  puddle: {
    id: 'puddle',
    label: 'Standing Water',
    gripMultiplier: 0.32,
    rollingResistance: 0.095,
    bumpAmplitudeM: 0.003,
    bumpFrequencyHz: 14,
  },
  grass: {
    id: 'grass',
    label: 'Grass',
    gripMultiplier: 0.25,
    rollingResistance: 0.068,
    bumpAmplitudeM: 0.018,
    bumpFrequencyHz: 14,
  },
  gravel: {
    id: 'gravel',
    label: 'Gravel Trap',
    gripMultiplier: 0.40,
    rollingResistance: 0.11,
    bumpAmplitudeM: 0.022,
    bumpFrequencyHz: 28,
  },
};

export function getSurfaceProperties(surface: SurfaceType): SurfaceProperties {
  return SURFACE_TABLE[surface];
}
