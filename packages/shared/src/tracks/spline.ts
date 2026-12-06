import {
  add3,
  clamp,
  cross3,
  dot3,
  lerp,
  norm3,
  scale3,
  sub3,
  type Vec3,
} from '../math/types.js';
import type { SurfaceType } from '../physics/surfaces.js';
import type {
  KerbZone,
  TrackControlPoint,
  TrackDefinition,
  TrackProjection,
  TrackSample,
} from './types.js';

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function evalClosedControlPoints(
  pts: TrackControlPoint[],
  u: number
): TrackControlPoint {
  const n = pts.length;
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * n;
  const i1 = Math.floor(scaled) % n;
  const t = scaled - Math.floor(scaled);

  const p0 = pts[(i1 - 1 + n) % n]!;
  const p1 = pts[i1]!;
  const p2 = pts[(i1 + 1) % n]!;
  const p3 = pts[(i1 + 2) % n]!;

  return {
    x: catmullRom(p0.x, p1.x, p2.x, p3.x, t),
    y: catmullRom(p0.y, p1.y, p2.y, p3.y, t),
    z: catmullRom(p0.z, p1.z, p2.z, p3.z, t),
    widthM: catmullRom(p0.widthM, p1.widthM, p2.widthM, p3.widthM, t),
    bankDeg: catmullRom(p0.bankDeg, p1.bankDeg, p2.bankDeg, p3.bankDeg, t),
  };
}

export class CompiledTrack {
  public readonly def: TrackDefinition;
  public readonly samples: TrackSample[];
  public readonly totalLengthM: number;

  constructor(def: TrackDefinition, sampleCount = 360) {
    this.def = def;

    // 1. Oversample raw Catmull-Rom to measure exact arc length
    const rawCount = sampleCount * 2;
    const rawPts: TrackControlPoint[] = [];
    const rawCumS: number[] = [0];
    let totalLen = 0;

    for (let i = 0; i < rawCount; i++) {
      const p = evalClosedControlPoints(def.points, i / rawCount);
      rawPts.push(p);
      if (i > 0) {
        const prev = rawPts[i - 1]!;
        totalLen += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
        rawCumS.push(totalLen);
      }
    }
    const lastP = rawPts[rawCount - 1]!;
    const firstP = rawPts[0]!;
    totalLen += Math.hypot(firstP.x - lastP.x, firstP.y - lastP.y, firstP.z - lastP.z);
    this.totalLengthM = totalLen;

    // 2. Resample uniformly by arc length
    const uniformPts: TrackControlPoint[] = [];
    let rawIdx = 0;
    for (let i = 0; i < sampleCount; i++) {
      const targetS = (i / sampleCount) * totalLen;
      while (rawIdx + 1 < rawCumS.length && rawCumS[rawIdx + 1]! < targetS) {
        rawIdx++;
      }
      const s0 = rawCumS[rawIdx]!;
      const s1 = rawIdx + 1 < rawCumS.length ? rawCumS[rawIdx + 1]! : totalLen;
      const a = rawPts[rawIdx]!;
      const b = rawPts[(rawIdx + 1) % rawCount]!;
      const t = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
      uniformPts.push({
        x: lerp(a.x, b.x, t),
        y: lerp(a.y, b.y, t),
        z: lerp(a.z, b.z, t),
        widthM: lerp(a.widthM, b.widthM, t),
        bankDeg: lerp(a.bankDeg, b.bankDeg, t),
      });
    }

    // 3. Build tangents, banked frames, curvature & ideal racing line
    const ds = totalLen / sampleCount;
    const prelim: TrackSample[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const prev = uniformPts[(i - 1 + sampleCount) % sampleCount]!;
      const curr = uniformPts[i]!;
      const next = uniformPts[(i + 1) % sampleCount]!;

      const tan = norm3({ x: next.x - prev.x, y: next.y - prev.y, z: next.z - prev.z });
      const flatRight = norm3(cross3(tan, { x: 0, y: 1, z: 0 }));
      const bankRad = (curr.bankDeg * Math.PI) / 180;
      const right = norm3(
        add3(scale3(flatRight, Math.cos(bankRad)), scale3({ x: 0, y: 1, z: 0 }, Math.sin(bankRad)))
      );
      const up = norm3(cross3(right, tan));

      // Signed horizontal curvature: positive = turning right (+X), negative = turning left (-X)
      const tPrev = norm3({ x: curr.x - prev.x, y: 0, z: curr.z - prev.z });
      const tNext = norm3({ x: next.x - curr.x, y: 0, z: next.z - curr.z });
      const dTan = sub3(tNext, tPrev);
      const kappa = dot3(dTan, flatRight) / Math.max(0.1, ds);

      prelim.push({
        sMeters: i * ds,
        sFrac: i / sampleCount,
        pos: { x: curr.x, y: curr.y, z: curr.z },
        tangent: tan,
        right,
        up,
        widthM: curr.widthM,
        bankRad,
        curvature: kappa,
        racingLineOffsetM: 0,
        brakeZone: false,
      });
    }

    // Smooth curvature & compute apex-hugging racing line + braking markers
    for (let i = 0; i < sampleCount; i++) {
      let sumK = 0;
      let aheadMaxK = 0;
      for (let k = -6; k <= 6; k++) {
        sumK += prelim[(i + k + sampleCount) % sampleCount]!.curvature;
      }
      const avgK = sumK / 13;
      for (let k = 4; k <= 24; k++) {
        const ak = Math.abs(prelim[(i + k) % sampleCount]!.curvature);
        if (ak > aheadMaxK) aheadMaxK = ak;
      }
      const s = prelim[i]!;
      const halfW = s.widthM * 0.5;
      // Turning right (+avgK) -> apex is on right (+halfW * 0.65); straight -> drifts toward upcoming turn outside
      const apexPull = clamp(avgK * 14, -1, 1) * (halfW - 1.35);
      s.racingLineOffsetM = apexPull;
      s.brakeZone = aheadMaxK > 0.026 && Math.abs(avgK) < 0.022;
    }

    // Smooth racingLineOffsetM with 2-pass box filter
    for (let pass = 0; pass < 2; pass++) {
      const smoothed = prelim.map((_, i) => {
        let acc = 0;
        for (let k = -5; k <= 5; k++) {
          acc += prelim[(i + k + sampleCount) % sampleCount]!.racingLineOffsetM;
        }
        return acc / 11;
      });
      for (let i = 0; i < sampleCount; i++) {
        prelim[i]!.racingLineOffsetM = smoothed[i]!;
      }
    }

    this.samples = prelim;
  }

  public sampleAtS(sMeters: number): TrackSample {
    const wrapped = ((sMeters % this.totalLengthM) + this.totalLengthM) % this.totalLengthM;
    const fIdx = (wrapped / this.totalLengthM) * this.samples.length;
    const i0 = Math.floor(fIdx) % this.samples.length;
    const i1 = (i0 + 1) % this.samples.length;
    const t = fIdx - Math.floor(fIdx);
    const a = this.samples[i0]!;
    const b = this.samples[i1]!;
    return {
      sMeters: wrapped,
      sFrac: wrapped / this.totalLengthM,
      pos: {
        x: lerp(a.pos.x, b.pos.x, t),
        y: lerp(a.pos.y, b.pos.y, t),
        z: lerp(a.pos.z, b.pos.z, t),
      },
      tangent: norm3({
        x: lerp(a.tangent.x, b.tangent.x, t),
        y: lerp(a.tangent.y, b.tangent.y, t),
        z: lerp(a.tangent.z, b.tangent.z, t),
      }),
      right: norm3({
        x: lerp(a.right.x, b.right.x, t),
        y: lerp(a.right.y, b.right.y, t),
        z: lerp(a.right.z, b.right.z, t),
      }),
      up: norm3({
        x: lerp(a.up.x, b.up.x, t),
        y: lerp(a.up.y, b.up.y, t),
        z: lerp(a.up.z, b.up.z, t),
      }),
      widthM: lerp(a.widthM, b.widthM, t),
      bankRad: lerp(a.bankRad, b.bankRad, t),
      curvature: lerp(a.curvature, b.curvature, t),
      racingLineOffsetM: lerp(a.racingLineOffsetM, b.racingLineOffsetM, t),
      brakeZone: a.brakeZone || b.brakeZone,
    };
  }

  public getKerbAt(sFrac: number): { left: number; right: number } {
    let left = 0;
    let right = 0;
    for (const kz of this.def.kerbs) {
      if (this.inFracRange(sFrac, kz.startFrac, kz.endFrac)) {
        const w = kz.widthM ?? 0.9;
        if (kz.side === 'left' || kz.side === 'both') left = Math.max(left, w);
        if (kz.side === 'right' || kz.side === 'both') right = Math.max(right, w);
      }
    }
    return { left, right };
  }

  private inFracRange(f: number, start: number, end: number): boolean {
    if (start <= end) return f >= start && f <= end;
    return f >= start || f <= end;
  }

  public projectPoint(x: number, z: number, yHint?: number): TrackProjection {
    const n = this.samples.length;
    let bestCoarseIdx = 0;
    let bestCoarseDistSq = Infinity;
    for (let i = 0; i < n; i += 4) {
      const p = this.samples[i]!.pos;
      const dx = x - p.x;
      const dz = z - p.z;
      const dyPenalty = yHint !== undefined ? (yHint - 0.19 - p.y) * 5.5 : 0;
      const d2 = dx * dx + dz * dz + dyPenalty * dyPenalty;
      if (d2 < bestCoarseDistSq) {
        bestCoarseDistSq = d2;
        bestCoarseIdx = i;
      }
    }

    let bestIdx = bestCoarseIdx;
    let bestDistSq = bestCoarseDistSq;
    for (let k = -4; k <= 4; k++) {
      const i = (bestCoarseIdx + k + n) % n;
      const p = this.samples[i]!.pos;
      const dx = x - p.x;
      const dz = z - p.z;
      const dyPenalty = yHint !== undefined ? (yHint - 0.19 - p.y) * 5.5 : 0;
      const d2 = dx * dx + dz * dz + dyPenalty * dyPenalty;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    // Refine along local tangent
    const sCenter = this.samples[bestIdx]!;
    const rel = { x: x - sCenter.pos.x, y: 0, z: z - sCenter.pos.z };
    const dsApprox = dot3(rel, { x: sCenter.tangent.x, y: 0, z: sCenter.tangent.z });
    const exactS = ((sCenter.sMeters + dsApprox) % this.totalLengthM + this.totalLengthM) % this.totalLengthM;
    const sample = this.sampleAtS(exactS);
    const latOffset = dot3({ x: x - sample.pos.x, y: 0, z: z - sample.pos.z }, sample.right);
    const halfW = sample.widthM * 0.5;
    const kerbs = this.getKerbAt(sample.sFrac);

    let surface: SurfaceType = 'asphalt';
    for (const sz of this.def.surfaceZones) {
      if (this.inFracRange(sample.sFrac, sz.startFrac, sz.endFrac)) {
        surface = sz.surface;
        break;
      }
    }

    const onTrack = Math.abs(latOffset) <= halfW + 0.5;
    const isWarehouse = this.def.theme === 'warehouse';
    if (latOffset < -halfW && latOffset >= -halfW - kerbs.left && kerbs.left > 0) {
      surface = 'kerb';
    } else if (latOffset > halfW && latOffset <= halfW + kerbs.right && kerbs.right > 0) {
      surface = 'kerb';
    } else if (Math.abs(Math.abs(latOffset) - halfW) <= 0.16) {
      surface = 'painted_line';
    } else if (Math.abs(latOffset) > halfW + 3.55) {
      surface = isWarehouse ? 'cobblestone' : 'gravel';
    } else if (Math.abs(latOffset) > halfW + 1.95) {
      surface = isWarehouse ? 'painted_line' : 'grass';
    } else if (Math.abs(latOffset) > halfW + 0.16) {
      // Matches painted FIA runoff apron rendered at [-halfW-1.9, halfW+1.9]
      surface = 'painted_line';
    }

    return {
      sMeters: exactS,
      sFrac: exactS / this.totalLengthM,
      lateralOffsetM: latOffset,
      widthM: sample.widthM,
      surface,
      onTrack,
      sample,
    };
  }

  public getGridPose(slotIndex: number): { pos: Vec3; yawRad: number } {
    // Staggered 2x2 F1/karting grid behind start line (sFrac = 0.985 -> 0.96)
    const row = Math.floor(slotIndex / 2);
    const col = slotIndex % 2;
    const sMeters = this.totalLengthM - 7.5 - row * 4.2;
    const sample = this.sampleAtS(sMeters);
    const lateral = col === 0 ? -1.55 : 1.55;
    const pos: Vec3 = add3(sample.pos, scale3(sample.right, lateral));
    const yawRad = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    return { pos, yawRad };
  }

  /**
   * Builds deterministic collision trimesh (road + runoff + outer barrier walls) shared by client & server.
   */
  public buildCollisionTrimesh(runoffHalfExtraM = 4.4, barrierHeightM = 1.15): {
    vertices: Float32Array;
    indices: Uint32Array;
  } {
    const n = this.samples.length;
    const cols = 6;
    const vertices = new Float32Array(n * cols * 3);
    const indices: number[] = [];

    for (let i = 0; i < n; i++) {
      const s = this.samples[i]!;
      const halfW = s.widthM * 0.5;
      const outer = halfW + runoffHalfExtraM;
      const offsets: Array<[number, number]> = [
        [-outer, barrierHeightM],
        [-outer, 0],
        [-halfW, 0],
        [halfW, 0],
        [outer, 0],
        [outer, barrierHeightM],
      ];
      for (let c = 0; c < cols; c++) {
        const [lat, h] = offsets[c]!;
        const p = add3(add3(s.pos, scale3(s.right, lat)), scale3(s.up, h));
        const base = (i * cols + c) * 3;
        vertices[base] = p.x;
        vertices[base + 1] = p.y;
        vertices[base + 2] = p.z;
      }
    }

    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = i * cols + c + 1;
        const d = next * cols + c;
        const e = next * cols + c + 1;
        indices.push(a, b, d, b, e, d);
      }
    }

    return { vertices, indices: new Uint32Array(indices) };
  }

  public sampleGround(x: number, y: number, z: number): {
    groundY: number;
    normal: Vec3;
    surface: SurfaceType;
    barrierPenetrationM: number;
    barrierInwardNormal: Vec3;
    trackTangent: Vec3;
  } {
    const proj = this.projectPoint(x, z, y);
    const halfW = proj.widthM * 0.5;
    const clampedLat = clamp(proj.lateralOffsetM, -halfW - 4.4, halfW + 4.4);
    // Tighter barrier buffer keeps karts close to the racing groove and away from deep off-track slides
    const wallEnvelopeM = halfW + 3.45;
    const absLat = Math.abs(proj.lateralOffsetM);
    const barrierPenetrationM = Math.max(0, absLat - wallEnvelopeM);
    const inwardSign = proj.lateralOffsetM >= 0 ? -1 : 1;
    const rx = proj.sample.right.x;
    const rz = proj.sample.right.z;
    const rLen = Math.hypot(rx, rz) || 1;
    return {
      groundY: proj.sample.pos.y + clampedLat * proj.sample.right.y,
      normal: proj.sample.up,
      surface: proj.surface,
      barrierPenetrationM,
      barrierInwardNormal: {
        x: (rx / rLen) * inwardSign,
        y: 0,
        z: (rz / rLen) * inwardSign,
      },
      trackTangent: proj.sample.tangent,
    };
  }

  /**
   * Builds lightweight barrier-wall-only trimesh (zero floor triangles in Rapier BVH -> 20x faster step).
   */
  public buildBarrierTrimesh(runoffHalfExtraM = 4.4, barrierHeightM = 1.15): {
    vertices: Float32Array;
    indices: Uint32Array;
  } {
    const n = this.samples.length;
    // 4 verts per slice: 0 left bottom, 1 left top, 2 right bottom, 3 right top
    const cols = 4;
    const vertices = new Float32Array(n * cols * 3);
    const indices: number[] = [];

    for (let i = 0; i < n; i++) {
      const s = this.samples[i]!;
      const outer = s.widthM * 0.5 + runoffHalfExtraM;
      const pts: Array<[number, number]> = [
        [-outer, -0.25],
        [-outer, barrierHeightM],
        [outer, -0.25],
        [outer, barrierHeightM],
      ];
      for (let c = 0; c < cols; c++) {
        const [lat, h] = pts[c]!;
        const p = add3(add3(s.pos, scale3(s.right, lat)), scale3(s.up, h));
        const base = (i * cols + c) * 3;
        vertices[base] = p.x;
        vertices[base + 1] = p.y;
        vertices[base + 2] = p.z;
      }
    }

    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      // Left wall
      const la = i * cols;
      const lb = i * cols + 1;
      const ld = next * cols;
      const le = next * cols + 1;
      indices.push(la, lb, ld, lb, le, ld);
      // Right wall
      const ra = i * cols + 2;
      const rb = i * cols + 3;
      const rd = next * cols + 2;
      const re = next * cols + 3;
      indices.push(ra, rd, rb, rb, rd, re);
    }

    return { vertices, indices: new Uint32Array(indices) };
  }
}

export function getKerbZones(def: TrackDefinition): KerbZone[] {
  return def.kerbs;
}
