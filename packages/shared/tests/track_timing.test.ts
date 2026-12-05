import { beforeAll, describe, expect, it } from 'vitest';
import {
  AiKartDriver,
  FIXED_DT,
  GhostPlayer,
  GhostRecorder,
  KART_CONFIGS,
  KartWorld,
  PHYSICS_VERSION,
  RaceLapTimer,
  SUNRISE_CIRCUIT,
  initPhysics,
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
    const kw = new KartWorld((x, _y, z) => SUNRISE_CIRCUIT.projectPoint(x, z).surface);
    const mesh = SUNRISE_CIRCUIT.buildCollisionTrimesh();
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
  });
});
