export type KartClassId =
  | 'rookie-rental'
  | 'junior-sprint'
  | 'pro-shifter-kz'
  | 'volt-ekart';

export type KartVisualStyle = 'gt-pod' | 'superkart' | 'aero-apex' | 'volt-racer';

export type DrivetrainType = 'centrifugal' | 'sequential' | 'electric';

export interface KartLivery {
  id: string;
  name: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
}

export interface KartTuning {
  tirePressureFrontPsi: number;
  tirePressureRearPsi: number;
  camberFrontDeg: number;
  toeFrontDeg: number;
  casterDeg: number;
  frontTrackWidthM: number;
  rearTrackWidthM: number;
  rearAxleStiffness: number; // 0.2..1.0
  brakeBiasFront: number; // 0.0..0.8 (0 for rear-only karts)
  finalDriveMultiplier: number; // 0.85..1.15
  seatOffsetZ: number; // -0.05 (forward) .. +0.05 (rearward)
}

export interface TuningDescriptor {
  key: keyof KartTuning;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  tooltip: string;
}

export const TUNING_DESCRIPTORS: TuningDescriptor[] = [
  {
    key: 'tirePressureFrontPsi',
    label: 'Front Tire Pressure',
    unit: 'PSI',
    min: 10,
    max: 22,
    step: 0.5,
    tooltip: 'Higher pressure warms tires faster and sharpens turn-in, but reduces peak footprint grip when hot.',
  },
  {
    key: 'tirePressureRearPsi',
    label: 'Rear Tire Pressure',
    unit: 'PSI',
    min: 10,
    max: 22,
    step: 0.5,
    tooltip: 'Lower rear pressure increases traction out of slow hairpins; higher pressure frees up the rear mid-corner.',
  },
  {
    key: 'camberFrontDeg',
    label: 'Front Camber',
    unit: 'deg',
    min: -3.0,
    max: 0.5,
    step: 0.25,
    tooltip: 'More negative camber boosts front grip in hard corners, slightly reducing straight-line braking bite.',
  },
  {
    key: 'toeFrontDeg',
    label: 'Front Toe',
    unit: 'deg',
    min: -1.5,
    max: 1.5,
    step: 0.1,
    tooltip: 'Negative (toe-out) gives sharper turn-in response; positive (toe-in) stabilizes high-speed straights.',
  },
  {
    key: 'casterDeg',
    label: 'Caster Angle',
    unit: 'deg',
    min: 6,
    max: 16,
    step: 0.5,
    tooltip: 'More caster increases inside-rear wheel lift on entry and strengthens steering self-aligning feel.',
  },
  {
    key: 'frontTrackWidthM',
    label: 'Front Track Width',
    unit: 'm',
    min: 0.96,
    max: 1.12,
    step: 0.01,
    tooltip: 'Wider front track increases front bite and stability; narrower front softens aggressive turn-in.',
  },
  {
    key: 'rearTrackWidthM',
    label: 'Rear Track Width',
    unit: 'm',
    min: 1.06,
    max: 1.24,
    step: 0.01,
    tooltip: 'Narrower rear increases lateral weight transfer to lift the inside rear wheel; wider rear plants the axle.',
  },
  {
    key: 'rearAxleStiffness',
    label: 'Rear Axle Stiffness',
    unit: '',
    min: 0.25,
    max: 1.0,
    step: 0.05,
    tooltip: 'More rear stiffness = less flex and less grip on corner exit, freeing rotation on high-grip rubber.',
  },
  {
    key: 'brakeBiasFront',
    label: 'Front Brake Bias',
    unit: '%',
    min: 0.0,
    max: 0.78,
    step: 0.02,
    tooltip: 'Shifts braking load forward for stability; rearward bias helps rotate into hairpins but risks rear lockup.',
  },
  {
    key: 'finalDriveMultiplier',
    label: 'Sprocket Ratio',
    unit: 'x',
    min: 0.85,
    max: 1.15,
    step: 0.02,
    tooltip: 'Higher ratio accelerates faster off corners at the cost of lower top speed on long straights.',
  },
  {
    key: 'seatOffsetZ',
    label: 'Seat Position',
    unit: 'm',
    min: -0.05,
    max: 0.05,
    step: 0.01,
    tooltip: 'Forward seat loads the front tires for sharper turn-in; rearward seat improves rear traction.',
  },
];

export interface KartConfig {
  id: KartClassId;
  name: string;
  subtitle: string;
  style: KartVisualStyle;
  description: string;
  // Masses & dimensions (SI units)
  chassisMassKg: number;
  driverMassKg: number;
  wheelbaseM: number;
  frontTrackM: number;
  rearTrackM: number;
  frontWheelRadiusM: number;
  rearWheelRadiusM: number;
  frontWheelWidthM: number;
  rearWheelWidthM: number;
  cogHeightM: number;
  cogRearBias: number; // fraction of wheelbase from front axle (0.58 = 58% rear weight)
  // Chassis flex & effective sidewall suspension
  wheelSpringK: number; // N/m
  wheelDamperC: number; // N*s/m
  restSuspensionM: number;
  chassisRollStiffnessFront: number; // Nm/rad equivalent transfer share
  chassisRollStiffnessRear: number;
  chassisTorsionalFlex: number; // higher = easier inside rear lift
  // Steering
  maxSteerRad: number;
  ackermannFactor: number;
  steerRateBaseRadS: number;
  steerRateHighSpeedRadS: number;
  // Tires (Pacejka Magic Formula)
  tireNominalMu: number;
  tireLoadSensitivity: number;
  pacejkaB: number;
  pacejkaC: number;
  pacejkaE: number;
  optimalTireTempC: number;
  // Aerodynamics
  cd: number;
  frontalAreaM2: number;
  clDownforce: number;
  // Powertrain
  drivetrainType: DrivetrainType;
  torqueCurve: ReadonlyArray<readonly [number, number]>; // [RPM, Nm]
  idleRpm: number;
  redlineRpm: number;
  revLimiterHardRpm: number;
  clutchEngageRpm: number;
  clutchLockRpm: number;
  engineInertiaKgM2: number;
  engineBrakeNm: number;
  drivetrainEfficiency: number;
  gearRatios: ReadonlyArray<number>;
  finalDrive: number;
  shiftTimeS: number;
  regenBrakeNm: number;
  // Brakes
  hasFrontBrakes: boolean;
  maxBrakeTorqueFrontNm: number; // total across front axle
  maxBrakeTorqueRearNm: number; // total on rear axle
  defaultBrakeBiasFront: number;
  // Visuals & targets
  liveries: KartLivery[];
  defaultTuning: KartTuning;
  targets: {
    topSpeedKmh: [number, number];
    accelBenchmarkLabel: string;
    accelTargetS: [number, number];
    accelTargetSpeedKmh: number;
    dryBrake80m: [number, number];
  };
}

export const KART_CONFIGS: Record<KartClassId, KartConfig> = {
  'rookie-rental': {
    id: 'rookie-rental',
    name: 'Rookie Rental',
    subtitle: 'GT-Pod · 4-Stroke 270cc',
    style: 'gt-pod',
    description:
      'Protected perimeter bumper kart with a governed 9 hp 4-stroke engine, centrifugal clutch, and rear-only hydraulic brake. Forgiving balance built to learn racing lines.',
    chassisMassKg: 95,
    driverMassKg: 70,
    wheelbaseM: 1.04,
    frontTrackM: 1.02,
    rearTrackM: 1.12,
    frontWheelRadiusM: 0.125,
    rearWheelRadiusM: 0.135,
    frontWheelWidthM: 0.13,
    rearWheelWidthM: 0.18,
    cogHeightM: 0.21,
    cogRearBias: 0.58,
    wheelSpringK: 42000,
    wheelDamperC: 2400,
    restSuspensionM: 0.035,
    chassisRollStiffnessFront: 0.42,
    chassisRollStiffnessRear: 0.58,
    chassisTorsionalFlex: 0.65,
    maxSteerRad: 0.46,
    ackermannFactor: 0.85,
    steerRateBaseRadS: 4.8,
    steerRateHighSpeedRadS: 2.6,
    tireNominalMu: 1.28,
    tireLoadSensitivity: 0.14,
    pacejkaB: 10.5,
    pacejkaC: 1.55,
    pacejkaE: 0.35,
    optimalTireTempC: 72,
    cd: 0.78,
    frontalAreaM2: 0.62,
    clDownforce: 0.02,
    drivetrainType: 'centrifugal',
    torqueCurve: [
      [1200, 12.8],
      [2400, 16.6],
      [3600, 18.3],
      [4400, 15.7],
      [5000, 10.8],
      [5350, 6.2],
      [5600, 2.0],
    ],
    idleRpm: 1350,
    redlineRpm: 5450,
    revLimiterHardRpm: 5650,
    clutchEngageRpm: 2100,
    clutchLockRpm: 2900,
    engineInertiaKgM2: 0.008,
    engineBrakeNm: 2.2,
    drivetrainEfficiency: 0.88,
    gearRatios: [1.0],
    finalDrive: 4.65,
    shiftTimeS: 0,
    regenBrakeNm: 0,
    hasFrontBrakes: false,
    maxBrakeTorqueFrontNm: 0,
    maxBrakeTorqueRearNm: 245,
    defaultBrakeBiasFront: 0,
    liveries: [
      { id: 'gt-orange', name: 'GT Orange', primaryHex: '#f97316', secondaryHex: '#1e293b', accentHex: '#fbbf24' },
      { id: 'gt-teal', name: 'Club Teal', primaryHex: '#0d9488', secondaryHex: '#0f172a', accentHex: '#f8fafc' },
      { id: 'gt-crimson', name: 'Rental Red', primaryHex: '#dc2626', secondaryHex: '#18181b', accentHex: '#e2e8f0' },
    ],
    defaultTuning: {
      tirePressureFrontPsi: 15,
      tirePressureRearPsi: 15,
      camberFrontDeg: -1.0,
      toeFrontDeg: -0.2,
      casterDeg: 10,
      frontTrackWidthM: 1.02,
      rearTrackWidthM: 1.12,
      rearAxleStiffness: 0.55,
      brakeBiasFront: 0,
      finalDriveMultiplier: 1.0,
      seatOffsetZ: 0,
    },
    targets: {
      topSpeedKmh: [57, 63],
      accelBenchmarkLabel: '0–50 km/h',
      accelTargetS: [4.2, 6.4],
      accelTargetSpeedKmh: 50,
      dryBrake80m: [38, 54],
    },
  },

  'junior-sprint': {
    id: 'junior-sprint',
    name: 'Junior Sprint',
    subtitle: 'The Superkart · 2-Stroke 125cc',
    style: 'superkart',
    description:
      'Classic light-chassis 2-stroke sprint kart (~18 hp). Razor-sharp front turn-in and a lively, high-revving narrow power band.',
    chassisMassKg: 80,
    driverMassKg: 70,
    wheelbaseM: 1.04,
    frontTrackM: 1.04,
    rearTrackM: 1.15,
    frontWheelRadiusM: 0.125,
    rearWheelRadiusM: 0.135,
    frontWheelWidthM: 0.13,
    rearWheelWidthM: 0.20,
    cogHeightM: 0.195,
    cogRearBias: 0.58,
    wheelSpringK: 48000,
    wheelDamperC: 2600,
    restSuspensionM: 0.032,
    chassisRollStiffnessFront: 0.45,
    chassisRollStiffnessRear: 0.55,
    chassisTorsionalFlex: 0.85,
    maxSteerRad: 0.44,
    ackermannFactor: 0.9,
    steerRateBaseRadS: 5.2,
    steerRateHighSpeedRadS: 2.7,
    tireNominalMu: 1.44,
    tireLoadSensitivity: 0.15,
    pacejkaB: 12.2,
    pacejkaC: 1.62,
    pacejkaE: 0.30,
    optimalTireTempC: 78,
    cd: 0.72,
    frontalAreaM2: 0.52,
    clDownforce: 0.05,
    drivetrainType: 'centrifugal',
    torqueCurve: [
      [2500, 6.0],
      [5000, 10.6],
      [7500, 14.0],
      [9500, 15.8],
      [11000, 15.8],
      [12000, 10.2],
      [12550, 4.4],
      [13200, 0.5],
    ],
    idleRpm: 2600,
    redlineRpm: 12800,
    revLimiterHardRpm: 13250,
    clutchEngageRpm: 4200,
    clutchLockRpm: 6200,
    engineInertiaKgM2: 0.0045,
    engineBrakeNm: 1.4,
    drivetrainEfficiency: 0.90,
    gearRatios: [1.0],
    finalDrive: 7.45,
    shiftTimeS: 0,
    regenBrakeNm: 0,
    hasFrontBrakes: false,
    maxBrakeTorqueFrontNm: 0,
    maxBrakeTorqueRearNm: 250,
    defaultBrakeBiasFront: 0,
    liveries: [
      { id: 'sk-red', name: 'Classic Corsa', primaryHex: '#ef4444', secondaryHex: '#f8fafc', accentHex: '#94a3b8' },
      { id: 'sk-yellow', name: 'Sprint Gold', primaryHex: '#eab308', secondaryHex: '#0f172a', accentHex: '#ef4444' },
      { id: 'sk-white', name: 'Works Ivory', primaryHex: '#f1f5f9', secondaryHex: '#0284c7', accentHex: '#dc2626' },
    ],
    defaultTuning: {
      tirePressureFrontPsi: 13.5,
      tirePressureRearPsi: 13.5,
      camberFrontDeg: -1.5,
      toeFrontDeg: -0.3,
      casterDeg: 11.5,
      frontTrackWidthM: 1.04,
      rearTrackWidthM: 1.15,
      rearAxleStiffness: 0.65,
      brakeBiasFront: 0,
      finalDriveMultiplier: 1.0,
      seatOffsetZ: 0,
    },
    targets: {
      topSpeedKmh: [81, 89],
      accelBenchmarkLabel: '0–80 km/h',
      accelTargetS: [5.0, 7.2],
      accelTargetSpeedKmh: 80,
      dryBrake80m: [34, 48],
    },
  },

  'pro-shifter-kz': {
    id: 'pro-shifter-kz',
    name: 'Pro Shifter KZ',
    subtitle: 'The Aero-Apex · 6-Speed Sequential',
    style: 'aero-apex',
    description:
      'Flagship 40 hp KZ shifter kart with 6-speed sequential gearbox, carbon aero nose cone, rear spoiler, and 4-wheel hydraulic brakes. Brutal launches and fierce corner speed.',
    chassisMassKg: 105,
    driverMassKg: 70,
    wheelbaseM: 1.06,
    frontTrackM: 1.06,
    rearTrackM: 1.18,
    frontWheelRadiusM: 0.128,
    rearWheelRadiusM: 0.140,
    frontWheelWidthM: 0.135,
    rearWheelWidthM: 0.215,
    cogHeightM: 0.185,
    cogRearBias: 0.54,
    wheelSpringK: 54000,
    wheelDamperC: 2900,
    restSuspensionM: 0.030,
    chassisRollStiffnessFront: 0.46,
    chassisRollStiffnessRear: 0.54,
    chassisTorsionalFlex: 0.90,
    maxSteerRad: 0.42,
    ackermannFactor: 0.92,
    steerRateBaseRadS: 5.5,
    steerRateHighSpeedRadS: 2.5,
    tireNominalMu: 1.68,
    tireLoadSensitivity: 0.12,
    pacejkaB: 13.5,
    pacejkaC: 1.65,
    pacejkaE: 0.28,
    optimalTireTempC: 82,
    cd: 0.66,
    frontalAreaM2: 0.48,
    clDownforce: 0.14,
    drivetrainType: 'sequential',
    torqueCurve: [
      [2000, 14.0],
      [5000, 21.0],
      [8000, 26.5],
      [10500, 29.0],
      [12000, 28.5],
      [12900, 17.5],
      [13400, 8.2],
      [14200, 0.5],
    ],
    idleRpm: 2400,
    redlineRpm: 13600,
    revLimiterHardRpm: 14200,
    clutchEngageRpm: 5800,
    clutchLockRpm: 8800,
    engineInertiaKgM2: 0.004,
    engineBrakeNm: 2.8,
    drivetrainEfficiency: 0.91,
    gearRatios: [2.05, 1.72, 1.48, 1.30, 1.18, 1.11],
    finalDrive: 4.95,
    shiftTimeS: 0.065,
    regenBrakeNm: 0,
    hasFrontBrakes: true,
    maxBrakeTorqueFrontNm: 310,
    maxBrakeTorqueRearNm: 230,
    defaultBrakeBiasFront: 0.62,
    liveries: [
      { id: 'aa-blue', name: 'Aero Cobalt', primaryHex: '#2563eb', secondaryHex: '#0f172a', accentHex: '#38bdf8' },
      { id: 'aa-carbon', name: 'Stealth Carbon', primaryHex: '#1e293b', secondaryHex: '#09090b', accentHex: '#f43f5e' },
      { id: 'aa-emerald', name: 'Apex Mint', primaryHex: '#059669', secondaryHex: '#111827', accentHex: '#a7f3d0' },
    ],
    defaultTuning: {
      tirePressureFrontPsi: 12.5,
      tirePressureRearPsi: 12.5,
      camberFrontDeg: -2.0,
      toeFrontDeg: -0.4,
      casterDeg: 13,
      frontTrackWidthM: 1.06,
      rearTrackWidthM: 1.18,
      rearAxleStiffness: 0.72,
      brakeBiasFront: 0.62,
      finalDriveMultiplier: 1.0,
      seatOffsetZ: 0,
    },
    targets: {
      topSpeedKmh: [120, 130],
      accelBenchmarkLabel: '0–100 km/h',
      accelTargetS: [3.4, 4.4],
      accelTargetSpeedKmh: 100,
      dryBrake80m: [19, 26],
    },
  },

  'volt-ekart': {
    id: 'volt-ekart',
    name: 'Volt E-Kart',
    subtitle: 'The Volt-Racer · Direct-Drive EV',
    style: 'volt-racer',
    description:
      'Enclosed-fairing electric racer delivering instant low-end torque, lift-off regenerative braking, and a heavy planted low center of gravity.',
    chassisMassKg: 120,
    driverMassKg: 70,
    wheelbaseM: 1.06,
    frontTrackM: 1.05,
    rearTrackM: 1.17,
    frontWheelRadiusM: 0.125,
    rearWheelRadiusM: 0.135,
    frontWheelWidthM: 0.135,
    rearWheelWidthM: 0.20,
    cogHeightM: 0.175,
    cogRearBias: 0.55,
    wheelSpringK: 52000,
    wheelDamperC: 2800,
    restSuspensionM: 0.030,
    chassisRollStiffnessFront: 0.45,
    chassisRollStiffnessRear: 0.55,
    chassisTorsionalFlex: 0.70,
    maxSteerRad: 0.44,
    ackermannFactor: 0.88,
    steerRateBaseRadS: 5.0,
    steerRateHighSpeedRadS: 2.6,
    tireNominalMu: 1.46,
    tireLoadSensitivity: 0.14,
    pacejkaB: 12.0,
    pacejkaC: 1.60,
    pacejkaE: 0.32,
    optimalTireTempC: 76,
    cd: 0.62,
    frontalAreaM2: 0.47,
    clDownforce: 0.06,
    drivetrainType: 'electric',
    torqueCurve: [
      [0, 38.0],
      [3000, 38.0],
      [5500, 37.0],
      [7500, 32.0],
      [8600, 10.5],
      [9050, 2.8],
      [9500, 0.0],
    ],
    idleRpm: 0,
    redlineRpm: 9000,
    revLimiterHardRpm: 9400,
    clutchEngageRpm: 0,
    clutchLockRpm: 0,
    engineInertiaKgM2: 0.0025,
    engineBrakeNm: 0.5,
    drivetrainEfficiency: 0.93,
    gearRatios: [1.0],
    finalDrive: 5.05,
    shiftTimeS: 0,
    regenBrakeNm: 9.5,
    hasFrontBrakes: true,
    maxBrakeTorqueFrontNm: 300,
    maxBrakeTorqueRearNm: 230,
    defaultBrakeBiasFront: 0.58,
    liveries: [
      { id: 'vr-neon', name: 'Volt Lime', primaryHex: '#84cc16', secondaryHex: '#f8fafc', accentHex: '#0f172a' },
      { id: 'vr-cyan', name: 'Plasma Cyan', primaryHex: '#06b6d4', secondaryHex: '#0f172a', accentHex: '#e2e8f0' },
      { id: 'vr-magenta', name: 'Hyper Violet', primaryHex: '#a855f7', secondaryHex: '#09090b', accentHex: '#bef264' },
    ],
    defaultTuning: {
      tirePressureFrontPsi: 13.5,
      tirePressureRearPsi: 13.5,
      camberFrontDeg: -1.6,
      toeFrontDeg: -0.25,
      casterDeg: 11.5,
      frontTrackWidthM: 1.05,
      rearTrackWidthM: 1.17,
      rearAxleStiffness: 0.65,
      brakeBiasFront: 0.58,
      finalDriveMultiplier: 1.0,
      seatOffsetZ: 0,
    },
    targets: {
      topSpeedKmh: [86, 94],
      accelBenchmarkLabel: '0–80 km/h',
      accelTargetS: [3.2, 4.2],
      accelTargetSpeedKmh: 80,
      dryBrake80m: [20, 28],
    },
  },
};

export const KART_IDS = Object.keys(KART_CONFIGS) as KartClassId[];
