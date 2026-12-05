import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  GhostPlayer,
  GhostRecorder,
  KART_CONFIGS,
  KartWorld,
  PHYSICS_VERSION,
  RaceLapTimer,
  SUNRISE_CIRCUIT,
  initPhysics,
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
});
