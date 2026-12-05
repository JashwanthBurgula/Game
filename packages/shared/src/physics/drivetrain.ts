import type { KartConfig, KartTuning } from '../karts/configs.js';
import { clamp, lerp } from '../math/types.js';

export interface DrivetrainState {
  engineRpm: number;
  gear: number; // 1-based (1..6 for sequential, 1 for single-speed/EV)
  shiftTimerS: number; // > 0 during shift cut/blip
  shiftDirection: -1 | 0 | 1;
  throttleFiltered: number;
  clutchEngagement: number; // 0..1
  rearAxleOmega: number; // rad/s (solid axle shared by RL & RR)
  frontWheelOmegaL: number; // rad/s
  frontWheelOmegaR: number; // rad/s
}

export interface DrivetrainStepResult {
  driveTorqueAtAxleNm: number;
  engineTorqueNm: number;
  totalGearRatio: number;
  revLimiterActive: boolean;
}

export function createInitialDrivetrainState(config: KartConfig): DrivetrainState {
  return {
    engineRpm: config.idleRpm,
    gear: 1,
    shiftTimerS: 0,
    shiftDirection: 0,
    throttleFiltered: 0,
    clutchEngagement: config.drivetrainType === 'electric' ? 1 : 0,
    rearAxleOmega: 0,
    frontWheelOmegaL: 0,
    frontWheelOmegaR: 0,
  };
}

export function lookupTorqueCurve(
  curve: ReadonlyArray<readonly [number, number]>,
  rpm: number
): number {
  if (curve.length === 0) return 0;
  const first = curve[0]!;
  if (rpm <= first[0]) return first[1];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1]!;
    const curr = curve[i]!;
    if (rpm <= curr[0]) {
      const span = curr[0] - prev[0];
      const t = span > 0 ? (rpm - prev[0]) / span : 0;
      return lerp(prev[1], curr[1], t);
    }
  }
  return curve[curve.length - 1]![1];
}

export function getTotalGearRatio(
  config: KartConfig,
  tuning: KartTuning,
  gear: number
): number {
  const idx = clamp(gear - 1, 0, config.gearRatios.length - 1);
  const gRatio = config.gearRatios[idx] ?? 1.0;
  return gRatio * config.finalDrive * tuning.finalDriveMultiplier;
}

export function stepDrivetrain(
  state: DrivetrainState,
  config: KartConfig,
  tuning: KartTuning,
  throttleInput: number,
  shiftUpCmd: boolean,
  shiftDownCmd: boolean,
  dt: number
): DrivetrainStepResult {
  // Realistic throttle response lag (~18/s for ICE, ~45/s instant for EV)
  const throttleRate = config.drivetrainType === 'electric' ? 45 : 18;
  const alphaT = 1 - Math.exp(-throttleRate * dt);
  state.throttleFiltered = lerp(state.throttleFiltered, clamp(throttleInput, 0, 1), alphaT);

  // Handle sequential shifts
  if (config.drivetrainType === 'sequential') {
    if (state.shiftTimerS > 0) {
      state.shiftTimerS = Math.max(0, state.shiftTimerS - dt);
      if (state.shiftTimerS === 0) {
        state.shiftDirection = 0;
      }
    } else if (shiftUpCmd && state.gear < config.gearRatios.length) {
      state.gear += 1;
      state.shiftTimerS = config.shiftTimeS;
      state.shiftDirection = 1;
    } else if (shiftDownCmd && state.gear > 1) {
      state.gear -= 1;
      state.shiftTimerS = config.shiftTimeS * 0.85;
      state.shiftDirection = -1;
    }
  }

  const totalRatio = getTotalGearRatio(config, tuning, state.gear);
  const rpmToRadS = Math.PI / 30;
  const radSToRpm = 30 / Math.PI;

  // Compute rev limiter factor
  let limiterCut = 1.0;
  let revLimiterActive = false;
  if (state.engineRpm >= config.redlineRpm) {
    revLimiterActive = true;
    const span = Math.max(50, config.revLimiterHardRpm - config.redlineRpm);
    limiterCut = clamp(1.0 - (state.engineRpm - config.redlineRpm) / span, 0, 1);
  }

  let effectiveThrottle = state.throttleFiltered;
  if (state.shiftTimerS > 0) {
    if (state.shiftDirection === 1) {
      // Ignition cut on upshift
      effectiveThrottle = 0;
    } else if (state.shiftDirection === -1) {
      // Throttle blip on downshift
      effectiveThrottle = Math.max(effectiveThrottle, 0.55);
    }
  }

  const rawCurveTorque = lookupTorqueCurve(config.torqueCurve, state.engineRpm);
  const driveTorque = rawCurveTorque * effectiveThrottle * limiterCut;

  // Engine braking / EV lift-off regen
  let dragTorque = 0;
  if (config.drivetrainType === 'electric') {
    const liftFactor = clamp(1.0 - state.throttleFiltered * 4, 0, 1);
    const speedSpinFactor = clamp(Math.abs(state.rearAxleOmega) / 15, 0, 1);
    dragTorque =
      (config.engineBrakeNm + config.regenBrakeNm * liftFactor) *
      speedSpinFactor *
      Math.sign(state.rearAxleOmega || 1);
  } else {
    const closedThrottle = clamp(1.0 - effectiveThrottle, 0, 1);
    const rpmAboveIdle = clamp((state.engineRpm - config.idleRpm) / 4000, 0, 1.5);
    dragTorque = config.engineBrakeNm * closedThrottle * rpmAboveIdle;
  }

  const netEngineTorque = driveTorque - dragTorque;

  // Clutch & solid rear axle coupling
  const targetEngineRpmFromAxle = Math.max(0, state.rearAxleOmega) * totalRatio * radSToRpm;

  if (config.drivetrainType === 'electric') {
    state.clutchEngagement = 1.0;
    state.engineRpm = clamp(targetEngineRpmFromAxle, 0, config.revLimiterHardRpm + 300);
    const axleTorque = netEngineTorque * totalRatio * config.drivetrainEfficiency;
    return {
      driveTorqueAtAxleNm: axleTorque,
      engineTorqueNm: netEngineTorque,
      totalGearRatio: totalRatio,
      revLimiterActive,
    };
  }

  // Centrifugal or launch clutch
  const engageSpan = Math.max(200, config.clutchLockRpm - config.clutchEngageRpm);
  const rpmForClutch = Math.max(state.engineRpm, targetEngineRpmFromAxle);
  let targetClutch = clamp((rpmForClutch - config.clutchEngageRpm) / engageSpan, 0, 1);

  // For sequential shifter once rolling, clutch stays locked unless bogging very low
  if (config.drivetrainType === 'sequential' && targetEngineRpmFromAxle > config.clutchEngageRpm) {
    targetClutch = 1.0;
  }
  state.clutchEngagement = lerp(state.clutchEngagement, targetClutch, 1 - Math.exp(-25 * dt));

  if (state.clutchEngagement > 0.96 && targetEngineRpmFromAxle >= config.idleRpm * 0.9) {
    // Locked clutch: engine RPM follows solid rear axle directly
    state.engineRpm = lerp(
      state.engineRpm,
      clamp(targetEngineRpmFromAxle, config.idleRpm, config.revLimiterHardRpm + 200),
      1 - Math.exp(-55 * dt)
    );
    const axleTorque = netEngineTorque * totalRatio * config.drivetrainEfficiency;
    return {
      driveTorqueAtAxleNm: axleTorque,
      engineTorqueNm: netEngineTorque,
      totalGearRatio: totalRatio,
      revLimiterActive,
    };
  }

  // Slipping clutch / idle: integrate engine flywheel freely against clutch slip torque
  const engineOmega = state.engineRpm * rpmToRadS;
  const axleEngineOmega = Math.max(0, state.rearAxleOmega) * totalRatio;
  const omegaDiff = engineOmega - axleEngineOmega;
  // Progressive centrifugal/launch clutch capacity prevents bogging engine below powerband on launch
  const launchTorqueCap =
    config.drivetrainType === 'sequential'
      ? lerp(6, 26, state.clutchEngagement)
      : lerp(4, 20, state.clutchEngagement);
  const clutchTorque = clamp(omegaDiff * 0.12 * state.clutchEngagement, -launchTorqueCap, launchTorqueCap);

  // Idle governor keeps engine alive when clutch disengaged
  let idleAssist = 0;
  if (state.engineRpm < config.idleRpm) {
    idleAssist = (config.idleRpm - state.engineRpm) * 0.025;
  }

  const dEngineOmega = ((netEngineTorque + idleAssist - clutchTorque) / config.engineInertiaKgM2) * dt;
  const nextEngineRpm = (engineOmega + dEngineOmega) * radSToRpm;
  state.engineRpm = clamp(nextEngineRpm, config.idleRpm * 0.75, config.revLimiterHardRpm + 250);

  const driveTorqueAtAxleNm = clutchTorque * totalRatio * config.drivetrainEfficiency;
  return {
    driveTorqueAtAxleNm,
    engineTorqueNm: netEngineTorque,
    totalGearRatio: totalRatio,
    revLimiterActive,
  };
}
