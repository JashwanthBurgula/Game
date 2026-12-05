import type { SurfaceType } from '../physics/surfaces.js';
import type { Vec3 } from '../math/types.js';

export type TrackTheme = 'sunrise' | 'warehouse' | 'ridgeline' | 'harbor';

export interface TrackControlPoint {
  x: number;
  y: number;
  z: number;
  widthM: number;
  bankDeg: number;
}

export interface KerbZone {
  startFrac: number; // 0..1 along spline
  endFrac: number;
  side: 'left' | 'right' | 'both';
  widthM?: number;
}

export interface SurfaceZone {
  startFrac: number;
  endFrac: number;
  surface: SurfaceType;
}

export interface TrackDefinition {
  id: string;
  name: string;
  subtitle: string;
  theme: TrackTheme;
  defaultLaps: number;
  sectors: [number, number]; // [S1 frac, S2 frac]
  points: TrackControlPoint[];
  kerbs: KerbZone[];
  surfaceZones: SurfaceZone[];
}

export interface TrackSample {
  sMeters: number;
  sFrac: number;
  pos: Vec3;
  tangent: Vec3;
  right: Vec3; // horizontal/banked right vector (+X relative to forward)
  up: Vec3;
  widthM: number;
  bankRad: number;
  curvature: number; // signed 1/R
  racingLineOffsetM: number; // ideal line lateral offset (-halfW..+halfW)
  brakeZone: boolean;
}

export interface TrackProjection {
  sMeters: number;
  sFrac: number;
  lateralOffsetM: number;
  widthM: number;
  surface: SurfaceType;
  onTrack: boolean;
  sample: TrackSample;
}
