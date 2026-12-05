import { beforeAll, describe, expect, it } from 'vitest';
import {
  AIR_DENSITY_KG_M3,
  FIXED_DT,
  GRAVITY_MPS2,
  KART_CONFIGS,
  KART_IDS,
  KartWorld,
  getSurfaceProperties,
  initPhysics,
  type KartClassId,
  type KartInput,
  type SurfaceType,
} from '../src/index.js';

const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
};

function createFlatWorld(surface: SurfaceType = 'asphalt'): KartWorld {
  const kw = new KartWorld();
  kw.addStaticBox({ x: 2000, y: 0.5, z: 2000 }, { x: 0, y: -0.5, z: 0 }, surface, 0.1, 0.3);
  return kw;
}

describe('Phase 1 — Physics Verification Suite (Section 4.9)', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('1. Free fall: 10 m drop lands in ~1.43 s (within 1%)', () => {
    const kw = createFlatWorld('asphalt');
    const cfg = KART_CONFIGS['pro-shifter-kz'];
    // Start so bottom of wheels/contact threshold is 10.0 m above y=0
    kw.addKart({
      id: 'k1',
      kartId: 'pro-shifter-kz',
      pos: { x: 0, y: 10.0 + cfg.cogHeightM, z: 0 },
    });

    let landTime = -1;
    for (let i = 0; i < 360; i++) {
      kw.step({ k1: ZERO_INPUT }, FIXED_DT);
      const tel = kw.getKartTelemetry('k1')!;
      if (tel.wheels.some((w) => w.contact)) {
        landTime = (i + 1) * FIXED_DT;
        break;
      }
    }

    const expected = Math.sqrt((2 * 10.0) / GRAVITY_MPS2); // ~1.4278 s
    expect(landTime).toBeGreaterThan(expected * 0.99);
    expect(landTime).toBeLessThan(expected * 1.01);
  });

  it('2. Coasting deceleration matches analytical aero drag + rolling resistance (< 2%)', () => {
    const kw = createFlatWorld('asphalt');
    const cfg = KART_CONFIGS['rookie-rental'];
    const totalMass = cfg.chassisMassKg + cfg.driverMassKg;
    kw.addKart({ id: 'k1', kartId: 'rookie-rental' });

    // Settle 0.25 s on ground, then launch at 22.22 m/s (80 km/h)
    for (let i = 0; i < 30; i++) kw.step({ k1: ZERO_INPUT }, FIXED_DT);
    const snap = kw.getKartState('k1')!;
    snap.linvel = { x: 0, y: 0, z: -22.22 };
    snap.drivetrain.rearAxleOmega = 22.22 / cfg.rearWheelRadiusM;
    snap.drivetrain.frontWheelOmegaL = 22.22 / cfg.frontWheelRadiusM;
    snap.drivetrain.frontWheelOmegaR = 22.22 / cfg.frontWheelRadiusM;
    kw.setKartState('k1', snap);

    // Integrate analytical coasting over 1.0 s (drag + rolling resistance + engine drag)
    // To isolate pure aero + rolling resistance cleanly, test EV with throttle=0.05 (zero regen, zero drive) or disable engine brake:
    // Here we compare speed after 1.0 s against analytical drag + rolling + idle engine brake at v=22.22->v_end.
    const crr = getSurfaceProperties('asphalt').rollingResistance;
    const rotInertiaMass =
      (0.055 + cfg.engineInertiaKgM2 * cfg.finalDrive * cfg.finalDrive) /
        (cfg.rearWheelRadiusM * cfg.rearWheelRadiusM) +
      (2 * 0.018) / (cfg.frontWheelRadiusM * cfg.frontWheelRadiusM);
    const effectiveMass = totalMass + rotInertiaMass;
    let vAnalytic = 22.22;
    for (let i = 0; i < 120; i++) {
      const fDrag = 0.5 * AIR_DENSITY_KG_M3 * cfg.cd * cfg.frontalAreaM2 * vAnalytic * vAnalytic;
      const fRoll = totalMass * GRAVITY_MPS2 * crr;
      const omega = vAnalytic / cfg.rearWheelRadiusM;
      const rpm = omega * cfg.finalDrive * (30 / Math.PI);
      const rpmNorm = Math.max(0, Math.min(1.5, (rpm - cfg.idleRpm) / 4000));
      const fEng = (cfg.engineBrakeNm * rpmNorm * cfg.finalDrive * cfg.drivetrainEfficiency) / cfg.rearWheelRadiusM;
      vAnalytic -= ((fDrag + fRoll + fEng) / effectiveMass) * FIXED_DT;
      kw.step({ k1: ZERO_INPUT }, FIXED_DT);
    }

    const vSim = kw.getKartTelemetry('k1')!.speedMps;
    const relErr = Math.abs(vSim - vAnalytic) / vAnalytic;
    expect(relErr).toBeLessThan(0.02);
  });

  it('3. Acceleration benchmark & top speed per kart fall within target ranges', () => {
    for (const kartId of KART_IDS) {
      const kw = createFlatWorld('asphalt');
      const cfg = KART_CONFIGS[kartId];
      kw.addKart({ id: 'k1', kartId });

      // Settle for 0.25 s
      for (let i = 0; i < 30; i++) kw.step({ k1: ZERO_INPUT }, FIXED_DT);

      let accelTimeS = -1;
      let maxSpeedKmh = 0;
      let prevShiftUp = false;

      // Full-throttle run for 22 seconds
      const totalTicks = 22 * 120;
      for (let i = 0; i < totalTicks; i++) {
        const tel = kw.getKartTelemetry('k1')!;
        let shiftUp = false;
        if (cfg.drivetrainType === 'sequential' && tel.gear < cfg.gearRatios.length) {
          if (tel.rpm > cfg.redlineRpm - 950 && !prevShiftUp) {
            shiftUp = true;
          }
        }
        prevShiftUp = shiftUp;

        kw.step(
          {
            k1: {
              throttle: 1.0,
              brake: 0,
              steer: 0,
              shiftUp,
              shiftDown: false,
            },
          },
          FIXED_DT
        );

        const afterTel = kw.getKartTelemetry('k1')!;
        if (afterTel.speedKmh > maxSpeedKmh) maxSpeedKmh = afterTel.speedKmh;
        if (accelTimeS < 0 && afterTel.speedKmh >= cfg.targets.accelTargetSpeedKmh) {
          accelTimeS = (i + 1) * FIXED_DT;
        }
      }

      const [minTop, maxTop] = cfg.targets.topSpeedKmh;
      const [minAcc, maxAcc] = cfg.targets.accelTargetS;

      expect(
        maxSpeedKmh,
        `${kartId} top speed ${maxSpeedKmh.toFixed(1)} km/h outside [${minTop}, ${maxTop}]`
      ).toBeGreaterThanOrEqual(minTop);
      expect(
        maxSpeedKmh,
        `${kartId} top speed ${maxSpeedKmh.toFixed(1)} km/h outside [${minTop}, ${maxTop}]`
      ).toBeLessThanOrEqual(maxTop);

      expect(
        accelTimeS,
        `${kartId} ${cfg.targets.accelBenchmarkLabel} = ${accelTimeS.toFixed(2)}s outside [${minAcc}, ${maxAcc}]`
      ).toBeGreaterThanOrEqual(minAcc);
      expect(
        accelTimeS,
        `${kartId} ${cfg.targets.accelBenchmarkLabel} = ${accelTimeS.toFixed(2)}s outside [${minAcc}, ${maxAcc}]`
      ).toBeLessThanOrEqual(maxAcc);
    }
  });

  it('4. Braking distance from 80 km/h matches targets on dry asphalt, wet asphalt, and grass', () => {
    const testBrakeDist = (
      kartId: KartClassId,
      surface: SurfaceType,
      brakeLevel: number
    ): number => {
      const kw = createFlatWorld(surface);
      const cfg = KART_CONFIGS[kartId];
      kw.addKart({ id: 'k1', kartId });

      for (let i = 0; i < 30; i++) kw.step({ k1: ZERO_INPUT }, FIXED_DT);
      const snap = kw.getKartState('k1')!;
      const v0 = 80 / 3.6;
      snap.linvel = { x: 0, y: 0, z: -v0 };
      snap.drivetrain.rearAxleOmega = v0 / cfg.rearWheelRadiusM;
      snap.drivetrain.frontWheelOmegaL = v0 / cfg.frontWheelRadiusM;
      snap.drivetrain.frontWheelOmegaR = v0 / cfg.frontWheelRadiusM;
      if (cfg.drivetrainType === 'sequential') snap.drivetrain.gear = 4;
      kw.setKartState('k1', snap);

      const startZ = kw.getKartPose('k1')!.pos.z;
      for (let i = 0; i < 120 * 12; i++) {
        kw.step(
          {
            k1: { throttle: 0, brake: brakeLevel, steer: 0, shiftUp: false, shiftDown: false },
          },
          FIXED_DT
        );
        if (kw.getKartTelemetry('k1')!.speedKmh < 1.0) break;
      }
      const endZ = kw.getKartPose('k1')!.pos.z;
      return Math.abs(endZ - startZ);
    };

    // Dry asphalt threshold brake per kart (modulated to ~70% to avoid lockup on rear-only, ~82% on 4-wheel)
    for (const kartId of KART_IDS) {
      const cfg = KART_CONFIGS[kartId];
      const brakePedal = cfg.hasFrontBrakes ? 0.80 : 0.72;
      const distDry = testBrakeDist(kartId, 'asphalt', brakePedal);
      const [minD, maxD] = cfg.targets.dryBrake80m;
      expect(
        distDry,
        `${kartId} dry 80->0 brake dist = ${distDry.toFixed(1)} m outside [${minD}, ${maxD}]`
      ).toBeGreaterThanOrEqual(minD);
      expect(
        distDry,
        `${kartId} dry 80->0 brake dist = ${distDry.toFixed(1)} m outside [${minD}, ${maxD}]`
      ).toBeLessThanOrEqual(maxD);
    }

    // Wet & Grass braking distances for 4-wheel brake Pro Shifter KZ
    const distWet = testBrakeDist('pro-shifter-kz', 'wet_asphalt', 0.55);
    expect(distWet).toBeGreaterThanOrEqual(33);
    expect(distWet).toBeLessThanOrEqual(48);

    const distGrass = testBrakeDist('pro-shifter-kz', 'grass', 0.45);
    expect(distGrass).toBeGreaterThanOrEqual(52);
    expect(distGrass).toBeLessThanOrEqual(76);
  });

  it('5. Skidpad: slick kart tires achieve 1.10 to 1.60 lateral g and lift inside rear wheel', () => {
    const kw = createFlatWorld('asphalt');
    kw.addKart({ id: 'k1', kartId: 'pro-shifter-kz' });
    for (let i = 0; i < 30; i++) kw.step({ k1: ZERO_INPUT }, FIXED_DT);

    // Accelerate to ~75 km/h then enter steady corner
    let prevShift = false;
    for (let i = 0; i < 320; i++) {
      const tel = kw.getKartTelemetry('k1')!;
      const shiftUp = tel.gear < 3 && tel.rpm > 12500 && !prevShift;
      prevShift = shiftUp;
      kw.step(
        { k1: { throttle: 1.0, brake: 0, steer: 0, shiftUp, shiftDown: false } },
        FIXED_DT
      );
    }

    let peakLatG = 0;
    let sawInsideRearLift = false;
    for (let i = 0; i < 360; i++) {
      const tel = kw.getKartTelemetry('k1')!;
      const throttle = tel.speedKmh < 68 ? 0.65 : 0.3;
      kw.step(
        { k1: { throttle, brake: 0, steer: 0.48, shiftUp: false, shiftDown: false } },
        FIXED_DT
      );
      const after = kw.getKartTelemetry('k1')!;
      if (Math.abs(after.latG) > peakLatG) peakLatG = Math.abs(after.latG);
      if (after.insideRearLift) sawInsideRearLift = true;
    }

    expect(peakLatG).toBeGreaterThanOrEqual(1.1);
    expect(peakLatG).toBeLessThanOrEqual(1.6);
    expect(sawInsideRearLift).toBe(true);
  });

  it('6. Determinism: identical 10s (1200-tick) run produces bit-exact identical state', () => {
    const runLog = (): ReturnType<KartWorld['getKartState']> => {
      const kw = createFlatWorld('asphalt');
      kw.addKart({ id: 'k1', kartId: 'pro-shifter-kz' });
      for (let i = 0; i < 1200; i++) {
        const input: KartInput = {
          throttle: i < 900 ? 0.9 : 0,
          brake: i >= 950 && i < 1100 ? 0.65 : 0,
          steer: i > 200 && i < 850 ? Math.sin(i * 0.02) * 0.65 : 0,
          shiftUp: i === 140 || i === 290 || i === 480,
          shiftDown: i === 980,
        };
        kw.step({ k1: input }, FIXED_DT);
      }
      return kw.getKartState('k1');
    };

    const s1 = runLog();
    const s2 = runLog();
    expect(s1).toEqual(s2);
  });

  it('7. Snapshot export/import rewind replays 300 ms window within reconciliation deadband (< 0.015 m)', () => {
    const buildInput = (i: number): KartInput => ({
      throttle: i < 800 ? 1.0 : 0.1,
      brake: i >= 850 ? 0.5 : 0,
      steer: i > 180 ? Math.cos(i * 0.015) * 0.5 : 0,
      shiftUp: i === 150 || i === 320,
      shiftDown: i === 900,
    });

    const kwA = createFlatWorld('asphalt');
    kwA.addKart({ id: 'k1', kartId: 'pro-shifter-kz' });

    let midSnap: ReturnType<KartWorld['getKartState']> = null;
    for (let i = 0; i < 536; i++) {
      kwA.step({ k1: buildInput(i) }, FIXED_DT);
      if (i === 499) {
        midSnap = kwA.getKartState('k1');
      }
    }
    const finalA = kwA.getKartState('k1')!;

    const kwB = createFlatWorld('asphalt');
    kwB.addKart({ id: 'k1', kartId: 'pro-shifter-kz' });
    kwB.setKartState('k1', midSnap!);
    for (let i = 500; i < 536; i++) {
      kwB.step({ k1: buildInput(i) }, FIXED_DT);
    }
    const finalB = kwB.getKartState('k1')!;

    const posErr = Math.hypot(
      finalB.pos.x - finalA.pos.x,
      finalB.pos.y - finalA.pos.y,
      finalB.pos.z - finalA.pos.z
    );
    const velErr = Math.hypot(
      finalB.linvel.x - finalA.linvel.x,
      finalB.linvel.y - finalA.linvel.y,
      finalB.linvel.z - finalA.linvel.z
    );
    expect(posErr).toBeLessThan(0.015);
    expect(velErr).toBeLessThan(0.25);
    expect(finalB.drivetrain.gear).toBe(finalA.drivetrain.gear);
  });
});
