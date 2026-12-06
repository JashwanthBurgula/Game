import { clamp } from '../math/types.js';

export interface TireInput {
  normalLoadN: number;
  slipRatio: number; // dimensionless (-1..+1+)
  slipAngleRad: number; // radians
  surfaceGrip: number; // multiplier (asphalt = 1.0)
  nominalMu: number;
  loadSensitivity: number; // ~0.14
  pacejkaB: number;
  pacejkaC: number;
  pacejkaE: number;
  tireTempC: number;
  optimalTempC: number;
  tireWear: number; // 0 = fresh, 1 = worn out
  pressurePsi: number;
  camberDeg: number; // signed relative to outside lean
  nominalWheelLoadN?: number;
  latStiffnessScale?: number;
  latGripScale?: number;
}

export interface TireForceOutput {
  lonForceN: number;
  latForceN: number;
  peakMu: number;
  combinedUtilization: number; // 0..1+
}

function magicFormula(x: number, B: number, C: number, E: number): number {
  const bx = B * x;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
}

/**
 * Computes temperature + pressure + wear grip scalar around optimal operating window.
 */
export function computeTireConditionFactor(
  tempC: number,
  optimalTempC: number,
  wear: number,
  pressurePsi: number
): number {
  const tempDiff = tempC - optimalTempC;
  // Cold tires lose ~10% grip; overheated (>+30C) lose up to ~12%
  const tempPenalty = tempDiff < 0
    ? clamp((-tempDiff / 60) * 0.12, 0, 0.14)
    : clamp((tempDiff / 45) * 0.12, 0, 0.15);

  // Optimal pressure around 13.5 PSI; +/- 6 PSI costs ~4% peak grip
  const pressPenalty = clamp(Math.abs(pressurePsi - 13.5) * 0.006, 0, 0.06);
  const wearPenalty = clamp(wear * 0.22, 0, 0.25);

  return clamp(1.0 - tempPenalty - pressPenalty - wearPenalty, 0.65, 1.03);
}

/**
 * Pacejka Magic Formula with load sensitivity and friction-ellipse combined slip.
 * Positive slipRatio => accelerating forward force (+lonForceN).
 * Positive slipAngle => wheel moving toward +right relative to heading => restoring lateral force (-latForceN).
 */
export function computeTireForces(input: TireInput): TireForceOutput {
  const Fz = Math.max(0, input.normalLoadN);
  if (Fz <= 1e-3) {
    return { lonForceN: 0, latForceN: 0, peakMu: 0, combinedUtilization: 0 };
  }

  const FzNom = input.nominalWheelLoadN ?? 420;
  // Load sensitivity: heavier load yields more grip, but less than proportional
  const loadRatio = clamp(Fz / FzNom, 0.15, 3.0);
  const loadFactor = Math.pow(loadRatio, -input.loadSensitivity);

  const condFactor = computeTireConditionFactor(
    input.tireTempC,
    input.optimalTempC,
    input.tireWear,
    input.pressurePsi
  );

  // Small camber thrust / peak bonus for negative camber in corners
  const camberFactor = clamp(1.0 + Math.abs(input.camberDeg) * 0.012, 0.96, 1.05);

  const peakMu = input.nominalMu * input.surfaceGrip * loadFactor * condFactor * camberFactor;
  const maxForce = peakMu * Fz;

  // Longitudinal magic formula (kappa typically peaks ~0.12..0.16; C_lon <= 1.40 preserves realistic ~82% sliding grip)
  const kappa = clamp(input.slipRatio, -1.5, 1.5);
  const B_lon = input.pacejkaB * 1.15;
  const C_lon = Math.min(input.pacejkaC, 1.38);
  const E_lon = input.pacejkaE;
  const pureLonNorm = magicFormula(kappa, B_lon, C_lon, E_lon);

  // Lateral magic formula (tan(alpha) scaled to ~rad peak around 9..11 deg; C_lat <= 1.28 gives progressive plateau instead of sudden drift snap)
  const alpha = clamp(input.slipAngleRad, -1.35, 1.35);
  const B_lat = input.pacejkaB * 0.96 * (input.latStiffnessScale ?? 1.0);
  const C_lat = Math.min(input.pacejkaC, 1.28);
  const E_lat = input.pacejkaE;
  const pureLatNorm = -magicFormula(Math.tan(alpha), B_lat, C_lat, E_lat);

  // Combined slip via friction ellipse weighting
  const peakKappa = 0.16;
  const peakTanAlpha = 0.20;
  const sLon = kappa / peakKappa;
  const sLat = Math.tan(alpha) / peakTanAlpha;
  const sTotal = Math.hypot(sLon, sLat);

  const maxLatForce = maxForce * (input.latGripScale ?? 1.0);
  let lonForceN = pureLonNorm * maxForce;
  let latForceN = pureLatNorm * maxLatForce;

  if (sTotal > 1e-4) {
    // Smoothly couple forces inside friction ellipse when both longitudinal & lateral slip exist
    const weightLon = Math.abs(sLon) / sTotal;
    const weightLat = Math.abs(sLat) / sTotal;
    const rawMag = Math.hypot(lonForceN, latForceN);
    const ellipseMax = Math.max(maxForce, maxLatForce);
    if (rawMag > ellipseMax) {
      // Scale into ellipse, preserving directional ratio while honoring slip magnitudes
      const scale = ellipseMax / rawMag;
      lonForceN *= scale * (0.92 + 0.08 * weightLon);
      latForceN *= scale * (0.92 + 0.08 * weightLat);
    } else if (sTotal > 1.0) {
      // Moderate combined-slip capacity reduction under heavy braking/wheelspin without abrupt tail-snap
      const combinedCap = ellipseMax * clamp(1.0 - 0.16 * Math.min(1.0, Math.abs(sLon) * Math.abs(sLat)), 0.80, 1.0);
      const curMag = Math.hypot(lonForceN, latForceN);
      if (curMag > combinedCap) {
        const s = combinedCap / curMag;
        lonForceN *= s;
        latForceN *= s;
      }
    }
  }

  const combinedUtilization = maxForce > 1 ? Math.hypot(lonForceN, latForceN) / maxForce : 0;

  return {
    lonForceN,
    latForceN,
    peakMu,
    combinedUtilization,
  };
}
