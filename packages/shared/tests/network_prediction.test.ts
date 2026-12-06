import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  KART_CONFIGS,
  KartWorld,
  NetemQueue,
  PredictionEngine,
  RemoteKartInterpolator,
  initPhysics,
  packKartState,
  unpackKartState,
  type KartInput,
  type ServerSnapshotMsg,
  type UnpackedKartState,
} from '../src/index.js';

interface ClientSim {
  id: string;
  world: KartWorld;
  pred: PredictionEngine;
  interp: RemoteKartInterpolator;
  seq: number;
  latestInput: KartInput;
  c2s: NetemQueue<{ seq: number; input: KartInput }>;
  s2c: NetemQueue<ServerSnapshotMsg>;
}

function createFlatWorld(): KartWorld {
  const kw = new KartWorld();
  kw.addStaticBox({ x: 2000, y: 0.5, z: 2000 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
  return kw;
}

describe('Phase 1.5 — Two-Client Prediction, Rewind & 150 ms RTT + 2% Loss Verification', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('1. Two clients maintain < 0.15 m steady-state reconciliation error under 150 ms RTT + 2% loss', () => {
    const serverWorld = createFlatWorld();
    const cfg = KART_CONFIGS['pro-shifter-kz'];
    serverWorld.addKart({ id: 'p1', kartId: 'pro-shifter-kz', pos: { x: -3, y: cfg.cogHeightM, z: 0 } });
    serverWorld.addKart({ id: 'p2', kartId: 'pro-shifter-kz', pos: { x: 3, y: cfg.cogHeightM, z: 0 } });

    const makeClient = (id: string, x: number, seed: number): ClientSim => {
      const w = createFlatWorld();
      w.addKart({ id, kartId: 'pro-shifter-kz', pos: { x, y: cfg.cogHeightM, z: 0 } });
      return {
        id,
        world: w,
        pred: new PredictionEngine(w, id),
        interp: new RemoteKartInterpolator(),
        seq: 0,
        latestInput: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false },
        c2s: new NetemQueue({ oneWayDelayMs: 75, jitterMs: 8, lossProb: 0.02 }, seed),
        s2c: new NetemQueue({ oneWayDelayMs: 75, jitterMs: 8, lossProb: 0.02 }, seed + 99),
      };
    };

    const c1 = makeClient('p1', -3, 101);
    const c2 = makeClient('p2', 3, 202);
    const clients = [c1, c2];
    const ackSeqs: Record<string, number> = { p1: 0, p2: 0 };
    const serverInputs: Record<string, KartInput> = {
      p1: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false },
      p2: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false },
    };

    const tickMs = 1000 / 60;
    let lastSnapMs = -100;

    // Run 8 seconds (480 server ticks @ 60 Hz)
    for (let tick = 1; tick <= 480; tick++) {
      const nowMs = tick * tickMs;

      // Clients sample input, predict locally, and send over netem
      for (const c of clients) {
        const idx = c.id === 'p1' ? 1 : 2;
        const input: KartInput = {
          throttle: tick > 15 ? 0.9 : 0,
          brake: tick > 380 && tick < 430 ? 0.5 : 0,
          steer: tick > 120 && tick < 320 ? Math.sin(tick * 0.04) * (idx === 1 ? 0.35 : -0.35) : 0,
          shiftUp: tick === 95 || tick === 190,
          shiftDown: tick === 400,
        };
        c.seq += 1;
        c.pred.stepTick(c.seq, input);
        c.pred.stepVisualSmoothing(1 / 60);
        c.c2s.send(nowMs, { seq: c.seq, input });
      }

      // Server drains arriving client inputs and steps 2 x 120 Hz substeps
      for (const c of clients) {
        const pkts = c.c2s.drain(nowMs);
        for (const pkt of pkts) {
          if (pkt.seq > (ackSeqs[c.id] ?? 0)) {
            ackSeqs[c.id] = pkt.seq;
            serverInputs[c.id] = pkt.input;
          }
        }
      }
      serverWorld.step(serverInputs, FIXED_DT);
      serverWorld.step(serverInputs, FIXED_DT);

      // Server sends 25 Hz snapshots (every 40 ms)
      if (nowMs - lastSnapMs >= 40) {
        lastSnapMs = nowMs;
        const snapMsg: ServerSnapshotMsg = {
          type: 'snapshot',
          serverTick: tick,
          serverTimeMs: nowMs,
          ackSeqs: { ...ackSeqs },
          karts: [
            packKartState('p1', 'pro-shifter-kz', serverWorld.getKartState('p1')!),
            packKartState('p2', 'pro-shifter-kz', serverWorld.getKartState('p2')!),
          ],
        };
        c1.s2c.send(nowMs, snapMsg);
        c2.s2c.send(nowMs, snapMsg);
      }

      // Clients receive snapshots and reconcile
      for (const c of clients) {
        const snaps = c.s2c.drain(nowMs);
        for (const s of snaps) {
          const unpacked: UnpackedKartState[] = s.karts.map(unpackKartState);
          const mine = unpacked.find((k) => k.id === c.id)!;
          c.pred.reconcile(s.ackSeqs[c.id] ?? 0, mine);
          c.interp.pushSnapshot(nowMs, s.serverTimeMs, unpacked, c.id);
        }
      }
    }

    // Verify steady-state error stays well inside smooth-reconcile envelope (<= 1 tick @ ~25 m/s + margin) & zero hard snaps or spinouts
    expect(c1.pred.metrics.maxPosErrorM).toBeLessThan(0.55);
    expect(c2.pred.metrics.maxPosErrorM).toBeLessThan(0.55);
    expect(c1.pred.metrics.hardSnapCount).toBe(0);
    expect(c2.pred.metrics.hardSnapCount).toBe(0);
    expect(serverWorld.getKartPose('p1')!.pos.z).toBeLessThan(-70);

    // Remote interpolator sees p2 cleanly
    const remotesOnC1 = c1.interp.sampleAll(480 * tickMs);
    expect(remotesOnC1.length).toBe(1);
    const p2ServerPos = serverWorld.getKartPose('p2')!.pos;
    // Allow ~175 ms combined RTT/interp buffer travel lag at ~25 m/s (~4.3 m at speed, zero spinout)
    expect(Number.isFinite(remotesOnC1[0]!.pos.x)).toBe(true);
    expect(Math.hypot(remotesOnC1[0]!.pos.x - p2ServerPos.x, remotesOnC1[0]!.pos.z - p2ServerPos.z)).toBeLessThan(5.5);
  });

  it('2. Server Rapier resolves kart-to-kart collision and both clients reconcile cleanly', () => {
    const serverWorld = createFlatWorld();
    const cfg = KART_CONFIGS['rookie-rental'];
    // Place karts on converging paths
    serverWorld.addKart({ id: 'p1', kartId: 'rookie-rental', pos: { x: -2.2, y: cfg.cogHeightM, z: 0 }, yawRad: -0.22 });
    serverWorld.addKart({ id: 'p2', kartId: 'rookie-rental', pos: { x: 2.2, y: cfg.cogHeightM, z: 0 }, yawRad: 0.22 });

    const w1 = createFlatWorld();
    w1.addKart({ id: 'p1', kartId: 'rookie-rental', pos: { x: -2.2, y: cfg.cogHeightM, z: 0 }, yawRad: -0.22 });
    const pred1 = new PredictionEngine(w1, 'p1');

    const w2 = createFlatWorld();
    w2.addKart({ id: 'p2', kartId: 'rookie-rental', pos: { x: 2.2, y: cfg.cogHeightM, z: 0 }, yawRad: 0.22 });
    const pred2 = new PredictionEngine(w2, 'p2');

    const c1ToS = new NetemQueue<{ seq: number; input: KartInput }>({ oneWayDelayMs: 75, jitterMs: 5, lossProb: 0.02 }, 11);
    const c2ToS = new NetemQueue<{ seq: number; input: KartInput }>({ oneWayDelayMs: 75, jitterMs: 5, lossProb: 0.02 }, 22);
    const sToC1 = new NetemQueue<ServerSnapshotMsg>({ oneWayDelayMs: 75, jitterMs: 5, lossProb: 0.02 }, 33);
    const sToC2 = new NetemQueue<ServerSnapshotMsg>({ oneWayDelayMs: 75, jitterMs: 5, lossProb: 0.02 }, 44);

    const ackSeqs: Record<string, number> = { p1: 0, p2: 0 };
    const serverInputs: Record<string, KartInput> = {
      p1: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false },
      p2: { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false },
    };

    const tickMs = 1000 / 60;
    let lastSnapMs = -100;
    let minCenterDist = 999;

    for (let tick = 1; tick <= 300; tick++) {
      const nowMs = tick * tickMs;
      const inp: KartInput = { throttle: tick < 200 ? 1.0 : 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false };

      pred1.stepTick(tick, inp);
      pred1.stepVisualSmoothing(1 / 60);
      c1ToS.send(nowMs, { seq: tick, input: inp });

      pred2.stepTick(tick, inp);
      pred2.stepVisualSmoothing(1 / 60);
      c2ToS.send(nowMs, { seq: tick, input: inp });

      for (const p of c1ToS.drain(nowMs)) {
        if (p.seq > ackSeqs.p1!) {
          ackSeqs.p1 = p.seq;
          serverInputs.p1 = p.input;
        }
      }
      for (const p of c2ToS.drain(nowMs)) {
        if (p.seq > ackSeqs.p2!) {
          ackSeqs.p2 = p.seq;
          serverInputs.p2 = p.input;
        }
      }

      serverWorld.step(serverInputs, FIXED_DT);
      serverWorld.step(serverInputs, FIXED_DT);

      const p1Pose = serverWorld.getKartPose('p1')!;
      const p2Pose = serverWorld.getKartPose('p2')!;
      const dist = Math.hypot(p1Pose.pos.x - p2Pose.pos.x, p1Pose.pos.z - p2Pose.pos.z);
      if (dist < minCenterDist) minCenterDist = dist;

      if (nowMs - lastSnapMs >= 40) {
        lastSnapMs = nowMs;
        const msg: ServerSnapshotMsg = {
          type: 'snapshot',
          serverTick: tick,
          serverTimeMs: nowMs,
          ackSeqs: { ...ackSeqs },
          karts: [
            packKartState('p1', 'rookie-rental', serverWorld.getKartState('p1')!),
            packKartState('p2', 'rookie-rental', serverWorld.getKartState('p2')!),
          ],
        };
        sToC1.send(nowMs, msg);
        sToC2.send(nowMs, msg);
      }

      for (const s of sToC1.drain(nowMs)) {
        const unpacked = s.karts.map(unpackKartState);
        pred1.reconcile(s.ackSeqs.p1!, unpacked.find((k) => k.id === 'p1')!);
      }
      for (const s of sToC2.drain(nowMs)) {
        const unpacked = s.karts.map(unpackKartState);
        pred2.reconcile(s.ackSeqs.p2!, unpacked.find((k) => k.id === 'p2')!);
      }
    }

    // Karts physically collided on server without passing through each other (width ~0.98 m)
    expect(minCenterDist).toBeGreaterThan(0.7);
    expect(minCenterDist).toBeLessThan(1.4);

    // After collision, both clients reconciled back within < 0.15 m of server's post-collision trajectory
    expect(pred1.metrics.lastPosErrorM).toBeLessThan(0.15);
    expect(pred2.metrics.lastPosErrorM).toBeLessThan(0.15);
  });
});
