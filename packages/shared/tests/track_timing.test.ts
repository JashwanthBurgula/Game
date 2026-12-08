import { beforeAll, describe, expect, it } from 'vitest';
import {
  AiKartDriver,
  CHAMPIONSHIP_POINTS,
  FIXED_DT,
  GhostPlayer,
  GhostRecorder,
  HARBOR_NIGHT,
  KART_CONFIGS,
  KartWorld,
  NEON_WAREHOUSE,
  PHYSICS_VERSION,
  RIDGELINE_RUN,
  RaceLapTimer,
  SUNRISE_CIRCUIT,
  TRACK_LIST,
  initPhysics,
  rankRacers,
  type KartInput,
} from '../src/index.js';

describe('Phase 3 — Sunrise Circuit Spline, Trimesh, Lap Timing & 20 Hz Ghost', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('1. Sunrise Circuit spline length, surface zones, and collision trimesh settle cleanly', () => {
    expect(SUNRISE_CIRCUIT.totalLengthM).toBeGreaterThan(750);
    expect(SUNRISE_CIRCUIT.totalLengthM).toBeLessThan(1100);

    const mesh = SUNRISE_CIRCUIT.buildCollisionTrimesh();
    expect(mesh.vertices.length).toBeGreaterThan(1000);
    expect(mesh.indices.length).toBeGreaterThan(1000);

    const kw = new KartWorld((x, _y, z) => SUNRISE_CIRCUIT.projectPoint(x, z).surface);
    kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.2, 0.35);

    const grid0 = SUNRISE_CIRCUIT.getGridPose(0);
    const cfg = KART_CONFIGS['pro-shifter-kz'];
    kw.addKart({
      id: 'p1',
      kartId: 'pro-shifter-kz',
      pos: { x: grid0.pos.x, y: grid0.pos.y + cfg.cogHeightM + 0.02, z: grid0.pos.z },
      yawRad: grid0.yawRad,
    });

    for (let i = 0; i < 120; i++) {
      kw.step(
        { p1: { throttle: 0, brake: 0.2, steer: 0, shiftUp: false, shiftDown: false } },
        FIXED_DT
      );
    }

    const tel = kw.getKartTelemetry('p1')!;
    expect(tel.wheels.every((w) => w.contact)).toBe(true);
    expect(tel.speedKmh).toBeLessThan(0.5);
  });

  it('2. LapTimer enforces S1 -> S2 -> Finish order and records valid lap/sector times', () => {
    const timer = new RaceLapTimer(SUNRISE_CIRCUIT);
    const completed: Array<{ lapMs: number; valid: boolean }> = [];

    // Start behind finish line at sFrac ~0.99
    const startSample = SUNRISE_CIRCUIT.sampleAtS(SUNRISE_CIRCUIT.totalLengthM * 0.99);
    timer.update(startSample.pos.x, startSample.pos.z, 0.05);

    // Cross finish line to begin Lap 1
    const s0 = SUNRISE_CIRCUIT.sampleAtS(5);
    timer.update(s0.pos.x, s0.pos.z, 0.05);
    expect(timer.state.lapNumber).toBe(1);

    // Simulate driving through 100 steps around entire circuit (~45s lap)
    for (let i = 1; i <= 100; i++) {
      const s = (i / 100) * SUNRISE_CIRCUIT.totalLengthM + 2;
      const sample = SUNRISE_CIRCUIT.sampleAtS(s);
      timer.update(sample.pos.x, sample.pos.z, 0.45, (lapMs, valid) => {
        completed.push({ lapMs, valid });
      });
    }

    expect(completed.length).toBe(1);
    expect(completed[0]!.valid).toBe(true);
    expect(completed[0]!.lapMs).toBeGreaterThan(40000);
    expect(completed[0]!.lapMs).toBeLessThan(50000);
    expect(timer.state.bestLapMs).toBe(completed[0]!.lapMs);
  });

  it('3. 20 Hz Sampled-State Ghost records physicsVersion and interpolates within < 0.05 m', () => {
    const rec = new GhostRecorder();
    rec.startNewLap();

    for (let ms = 0; ms <= 5000; ms += 10) {
      const s = (ms / 5000) * 80;
      const sample = SUNRISE_CIRCUIT.sampleAtS(s);
      rec.sample(
        ms,
        sample.pos,
        { x: 0, y: 0, z: 0, w: 1 },
        Math.sin(ms * 0.002) * 0.15,
        16
      );
    }

    const saved = rec.finalize(SUNRISE_CIRCUIT.def.id, 'pro-shifter-kz', 5000)!;
    expect(saved.physicsVersion).toBe(PHYSICS_VERSION);
    expect(saved.frames.length).toBeGreaterThanOrEqual(95);

    const player = new GhostPlayer();
    player.setRecording(saved);

    const midpoint = player.sampleAt(2525)!;
    const exactSample = SUNRISE_CIRCUIT.sampleAtS((2525 / 5000) * 80);
    const err = Math.hypot(
      midpoint.pos.x - exactSample.pos.x,
      midpoint.pos.y - exactSample.pos.y,
      midpoint.pos.z - exactSample.pos.z
    );
    expect(err).toBeLessThan(0.05);
  });

  it('4. 3 AI karts race cleanly through Turn 1 & switchbacks on Sunrise Circuit', () => {
    const kw = new KartWorld(
      (x, y, z) => SUNRISE_CIRCUIT.projectPoint(x, z, y).surface,
      (x, y, z) => SUNRISE_CIRCUIT.sampleGround(x, y, z)
    );
    const mesh = SUNRISE_CIRCUIT.buildBarrierTrimesh();
    kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.25, 0.35);

    const cfg = KART_CONFIGS['pro-shifter-kz'];
    const bots = [
      { id: 'ai1', ai: new AiKartDriver('hard', 0) },
      { id: 'ai2', ai: new AiKartDriver('medium', 1) },
      { id: 'ai3', ai: new AiKartDriver('pro', 2) },
    ];

    bots.forEach((b, idx) => {
      const g = SUNRISE_CIRCUIT.getGridPose(idx);
      kw.addKart({
        id: b.id,
        kartId: 'pro-shifter-kz',
        pos: { x: g.pos.x, y: g.pos.y + cfg.cogHeightM + 0.02, z: g.pos.z },
        yawRad: g.yawRad,
      });
    });

    // Step 18 seconds @ 120 Hz
    for (let step = 0; step < 2160; step++) {
      const perceptions = bots.map((b) => ({
        id: b.id,
        pos: kw.getKartPose(b.id)!.pos,
        rot: kw.getKartPose(b.id)!.rot,
        telemetry: kw.getKartTelemetry(b.id)!,
        kartId: 'pro-shifter-kz' as const,
      }));
      const inputs: Record<string, KartInput> = {};
      for (let i = 0; i < bots.length; i++) {
        inputs[bots[i]!.id] = bots[i]!.ai.computeInput(perceptions[i]!, perceptions, SUNRISE_CIRCUIT);
      }
      kw.step(inputs, FIXED_DT);
    }

    for (const b of bots) {
      const pose = kw.getKartPose(b.id)!;
      const proj = SUNRISE_CIRCUIT.projectPoint(pose.pos.x, pose.pos.z);
      expect(kw.getKartTelemetry(b.id)!.speedKmh).toBeGreaterThan(25);
      // Should have navigated well past Turn 1 & Turn 2 (> 200 m around track)
      expect(proj.sFrac).toBeGreaterThan(0.22);
      expect(Math.abs(proj.lateralOffsetM)).toBeLessThan(proj.widthM * 0.5 + 3.0);
    }
  }, 20_000);

  it('5. All 4 concept tracks build valid trimeshes and disambiguate Neon Warehouse overpass by yHint', () => {
    expect(TRACK_LIST.length).toBe(4);
    expect(NEON_WAREHOUSE.totalLengthM).toBeGreaterThan(500);
    expect(HARBOR_NIGHT.totalLengthM).toBeGreaterThan(800);
    expect(RIDGELINE_RUN.totalLengthM).toBeGreaterThan(900);

    // Neon Warehouse crosses (0, 0) on both lower underpass (y=0) and upper bridge (y=3.9)
    const under = NEON_WAREHOUSE.projectPoint(0, 0, 0.2);
    const over = NEON_WAREHOUSE.projectPoint(0, 0, 4.1);
    expect(under.sample.pos.y).toBeLessThan(0.8);
    expect(over.sample.pos.y).toBeGreaterThan(3.0);
    expect(Math.abs(under.sFrac - over.sFrac)).toBeGreaterThan(0.2);

    // Every track settles a kart cleanly on grid slot 0
    for (const track of TRACK_LIST) {
      const mesh = track.buildBarrierTrimesh();
      const kw = new KartWorld(
        (x, y, z) => track.projectPoint(x, z, y).surface,
        (x, y, z) => track.sampleGround(x, y, z)
      );
      kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.2, 0.35);
      const grid0 = track.getGridPose(0);
      const cfg = KART_CONFIGS['rookie-rental'];
      kw.addKart({
        id: 'p1',
        kartId: 'rookie-rental',
        pos: { x: grid0.pos.x, y: grid0.pos.y + cfg.cogHeightM + 0.02, z: grid0.pos.z },
        yawRad: grid0.yawRad,
      });
      for (let i = 0; i < 90; i++) {
        kw.step({ p1: { throttle: 0, brake: 0.4, steer: 0, shiftUp: false, shiftDown: false } }, FIXED_DT);
      }
      const tel = kw.getKartTelemetry('p1')!;
      expect(tel.wheels.every((w) => w.contact)).toBe(true);
    }
  }, 15_000);

  it('6. Wet weather reduces asphalt grip and rankRacers computes Championship standings', () => {
    const kw = new KartWorld();
    kw.addStaticBox({ x: 300, y: 0.5, z: 300 }, { x: 0, y: -0.5, z: 0 }, 'asphalt');
    kw.setWeather('wet');
    const cfg = KART_CONFIGS['pro-shifter-kz'];
    kw.addKart({ id: 'w1', kartId: 'pro-shifter-kz', pos: { x: 0, y: cfg.cogHeightM + 0.01, z: 0 } });
    for (let i = 0; i < 60; i++) {
      kw.step({ w1: { throttle: 0.2, brake: 0, steer: 0, shiftUp: false, shiftDown: false } }, FIXED_DT);
    }
    const tel = kw.getKartTelemetry('w1')!;
    expect(['wet_asphalt', 'puddle']).toContain(tel.wheels[0].surface);

    const ranked = rankRacers([
      { id: 'b', name: 'Bot', isPlayer: false, kartId: 'pro-shifter-kz', lapNumber: 3, progressFrac: 0.9, raceStarted: true, finished: false, finishTimeMs: null, bestLapMs: 42000 },
      { id: 'p', name: 'You', isPlayer: true, kartId: 'pro-shifter-kz', lapNumber: 4, progressFrac: 0.01, raceStarted: true, finished: true, finishTimeMs: 124500, bestLapMs: 41000 },
    ]);
    expect(ranked[0]!.id).toBe('p');
    expect(ranked[0]!.place).toBe(1);
    expect(ranked[0]!.pointsAwarded).toBe(CHAMPIONSHIP_POINTS[0]);
    expect(ranked[1]!.pointsAwarded).toBe(CHAMPIONSHIP_POINTS[1]);
  });

  it('7. High-speed turn-in resists excessive drift and painted FIA apron keeps tarmac grip', () => {
    // Painted green runoff apron outside white line matches visual shoulder width (not icy grass!)
    const apronPt = SUNRISE_CIRCUIT.sampleAtS(100);
    const apronProj = SUNRISE_CIRCUIT.projectPoint(
      apronPt.pos.x + apronPt.right.x * (apronPt.widthM * 0.5 + 1.2),
      apronPt.pos.z + apronPt.right.z * (apronPt.widthM * 0.5 + 1.2)
    );
    expect(apronProj.surface).toBe('painted_line');

    const kw = new KartWorld(
      (x, y, z) => SUNRISE_CIRCUIT.projectPoint(x, z, y).surface,
      (x, y, z) => SUNRISE_CIRCUIT.sampleGround(x, y, z)
    );
    const cfg = KART_CONFIGS['pro-shifter-kz'];
    kw.addKart({ id: 'p1', kartId: 'pro-shifter-kz', pos: { x: apronPt.pos.x, y: apronPt.pos.y + cfg.cogHeightM, z: apronPt.pos.z } });
    // Flat ground check at ~100 km/h with sustained 0.65 steer input (must carve turn without snapping > 18 deg rear slip)
    const flatKw = new KartWorld();
    flatKw.addStaticBox({ x: 2000, y: 0.5, z: 2000 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
    flatKw.addKart({ id: 's1', kartId: 'pro-shifter-kz' });
    for (let i = 0; i < 30; i++) flatKw.step({ s1: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false } }, FIXED_DT);
    const snap = flatKw.getKartState('s1')!;
    snap.linvel = { x: 0, y: 0, z: -27.5 };
    snap.drivetrain.gear = 5;
    snap.drivetrain.rearAxleOmega = 27.5 / cfg.rearWheelRadiusM;
    snap.drivetrain.frontWheelOmegaL = 27.5 / cfg.frontWheelRadiusM;
    snap.drivetrain.frontWheelOmegaR = 27.5 / cfg.frontWheelRadiusM;
    flatKw.setKartState('s1', snap);

    let maxRearSlipDeg = 0;
    for (let i = 0; i < 240; i++) {
      flatKw.step({ s1: { throttle: 0.85, brake: 0, steer: 0.65, shiftUp: false, shiftDown: false } }, FIXED_DT);
      const t = flatKw.getKartTelemetry('s1')!;
      maxRearSlipDeg = Math.max(maxRearSlipDeg, Math.abs(t.wheels[2].slipAngleDeg), Math.abs(t.wheels[3].slipAngleDeg));
    }
    const finalTel = flatKw.getKartTelemetry('s1')!;
    expect(maxRearSlipDeg).toBeLessThan(14);
    expect(finalTel.speedKmh).toBeGreaterThan(78);
  });

  it('8. Glancing barrier impact smoothly deflects kart back inward without wall-pinning', () => {
    const kw = new KartWorld(
      (x, y, z) => SUNRISE_CIRCUIT.projectPoint(x, z, y).surface,
      (x, y, z) => SUNRISE_CIRCUIT.sampleGround(x, y, z)
    );
    const mesh = SUNRISE_CIRCUIT.buildBarrierTrimesh();
    kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.22, 0.08);
    const cfg = KART_CONFIGS['pro-shifter-kz'];

    const t1 = SUNRISE_CIRCUIT.sampleAtS(SUNRISE_CIRCUIT.totalLengthM * 0.16);
    const edgeLat = -(t1.widthM * 0.5 + 3.55); // against tighter outer left barrier in T1
    const wallYaw = Math.atan2(-t1.tangent.x, -t1.tangent.z) + 0.22; // angled toward left wall
    kw.addKart({
      id: 'w1',
      kartId: 'pro-shifter-kz',
      pos: {
        x: t1.pos.x + t1.right.x * edgeLat,
        y: t1.pos.y + cfg.cogHeightM + 0.02,
        z: t1.pos.z + t1.right.z * edgeLat,
      },
      yawRad: wallYaw,
    });
    const st = kw.getKartState('w1')!;
    const v0 = 24;
    st.linvel = { x: -Math.sin(wallYaw) * v0, y: 0, z: -Math.cos(wallYaw) * v0 };
    st.drivetrain.gear = 4;
    st.drivetrain.rearAxleOmega = v0 / cfg.rearWheelRadiusM;
    kw.setKartState('w1', st);

    // Steer right (away from left wall) on throttle for 1.5 s -> must bounce inward & escape cleanly
    for (let i = 0; i < 180; i++) {
      kw.step({ w1: { throttle: 0.9, brake: 0, steer: 0.75, shiftUp: false, shiftDown: false } }, FIXED_DT);
    }
    const endPose = kw.getKartPose('w1')!;
    const endProj = SUNRISE_CIRCUIT.projectPoint(endPose.pos.x, endPose.pos.z, endPose.pos.y);
    const endTel = kw.getKartTelemetry('w1')!;
    expect(Math.abs(endProj.lateralOffsetM)).toBeLessThan(t1.widthM * 0.5 + 2.4);
    expect(endTel.speedKmh).toBeGreaterThan(55);
  });

  it('9. Real-time race ranking tracks grid -> start line -> overtake -> finish cleanly without AI free lap', () => {
    const pTimer = new RaceLapTimer(SUNRISE_CIRCUIT);
    const aiTimer = new RaceLapTimer(SUNRISE_CIRCUIT);

    const gridAi = SUNRISE_CIRCUIT.getGridPose(0);
    const gridPlayer = SUNRISE_CIRCUIT.getGridPose(3);
    pTimer.update(gridPlayer.pos.x, gridPlayer.pos.z, 0);
    aiTimer.update(gridAi.pos.x, gridAi.pos.z, 0);

    // At starting grid, grid0 is ahead of grid3
    const gridRank = rankRacers([
      {
        id: 'player',
        name: 'Player',
        isPlayer: true,
        kartId: 'rookie-rental',
        lapNumber: pTimer.state.lapNumber,
        progressFrac: pTimer.state.progressFrac,
        hasStartedLap: pTimer.state.hasStartedLap,
        raceStarted: false,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      },
      {
        id: 'ai',
        name: 'AI',
        isPlayer: false,
        kartId: 'rookie-rental',
        lapNumber: aiTimer.state.lapNumber,
        progressFrac: aiTimer.state.progressFrac,
        hasStartedLap: aiTimer.state.hasStartedLap,
        raceStarted: false,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      },
    ]);
    expect(gridRank.find((r) => r.id === 'ai')!.place).toBe(1);
    expect(gridRank.find((r) => r.id === 'player')!.place).toBe(2);

    // Both cross start line -> BOTH stay on Lap 1 (no free +1 lap for AI), and player overtakes at 50m
    const afterStartAi = SUNRISE_CIRCUIT.sampleAtS(12);
    const afterStartPlayer = SUNRISE_CIRCUIT.sampleAtS(50);
    aiTimer.update(afterStartAi.pos.x, afterStartAi.pos.z, 0.5);
    pTimer.update(afterStartPlayer.pos.x, afterStartPlayer.pos.z, 0.5);
    expect(aiTimer.state.lapNumber).toBe(1);
    expect(pTimer.state.lapNumber).toBe(1);
    expect(pTimer.state.hasStartedLap).toBe(true);

    const midRank = rankRacers([
      {
        id: 'player',
        name: 'Player',
        isPlayer: true,
        kartId: 'rookie-rental',
        lapNumber: pTimer.state.lapNumber,
        progressFrac: pTimer.state.progressFrac,
        hasStartedLap: pTimer.state.hasStartedLap,
        raceStarted: true,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      },
      {
        id: 'ai',
        name: 'AI',
        isPlayer: false,
        kartId: 'rookie-rental',
        lapNumber: aiTimer.state.lapNumber,
        progressFrac: aiTimer.state.progressFrac,
        hasStartedLap: aiTimer.state.hasStartedLap,
        raceStarted: true,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      },
    ]);
    expect(midRank.find((r) => r.id === 'player')!.place).toBe(1);
    expect(midRank.find((r) => r.id === 'ai')!.place).toBe(2);
  });
});
