import {
  clamp,
  len3,
  quatYaw,
  sub3,
  type Quat,
  type Vec3,
} from '../math/types.js';
import {
  FIXED_DT,
  type KartInput,
  type KartSnapshotState,
  type KartWorld,
} from '../physics/vehicle.js';
import type { UnpackedKartState } from './protocol.js';

export const RECONCILE_POS_THRESHOLD_M = 0.02;
export const RECONCILE_YAW_THRESHOLD_DEG = 0.5;
export const RECONCILE_HARD_SNAP_M = 0.75;
export const RECONCILE_DECAY_HZ = 14;
export const RECONCILE_MAX_CORRECTION_MPS = 2.5;
export const PREDICTION_RING_SIZE = 128;

interface RingEntry {
  seq: number;
  input: KartInput;
  postState: KartSnapshotState;
}

export interface ReconciliationMetrics {
  lastPosErrorM: number;
  maxPosErrorM: number;
  reconcileCount: number;
  hardSnapCount: number;
  pendingInputs: number;
}

export class PredictionEngine {
  private readonly ring: RingEntry[] = [];
  private visualOffsetPos: Vec3 = { x: 0, y: 0, z: 0 };
  private visualOffsetYaw = 0;

  public metrics: ReconciliationMetrics = {
    lastPosErrorM: 0,
    maxPosErrorM: 0,
    reconcileCount: 0,
    hardSnapCount: 0,
    pendingInputs: 0,
  };

  constructor(
    private readonly localWorld: KartWorld,
    private readonly localKartId: string
  ) {}

  public reset(): void {
    this.ring.length = 0;
    this.visualOffsetPos = { x: 0, y: 0, z: 0 };
    this.visualOffsetYaw = 0;
    this.metrics = {
      lastPosErrorM: 0,
      maxPosErrorM: 0,
      reconcileCount: 0,
      hardSnapCount: 0,
      pendingInputs: 0,
    };
  }

  /**
   * Steps the local-only prediction world by one 60 Hz tick (2 x 120 Hz substeps)
   * and records the resulting state at `seq` in the ring buffer.
   */
  public stepTick(seq: number, input: KartInput): void {
    this.localWorld.step({ [this.localKartId]: input }, FIXED_DT);
    this.localWorld.step({ [this.localKartId]: input }, FIXED_DT);
    const postState = this.localWorld.getKartState(this.localKartId);
    if (!postState) return;

    this.ring.push({
      seq,
      input: { ...input },
      postState,
    });
    if (this.ring.length > PREDICTION_RING_SIZE) {
      this.ring.shift();
    }
    this.metrics.pendingInputs = this.ring.length;
  }

  /**
   * Reconciles local prediction against authoritative server state at `ackSeq`.
   */
  public reconcile(ackSeq: number, serverState: UnpackedKartState): void {
    if (ackSeq <= 0) return;

    const idx = this.ring.findIndex((e) => e.seq === ackSeq);
    if (idx === -1) {
      // Snapshot is older than our ring buffer or first sync after join
      const current = this.localWorld.getKartState(this.localKartId);
      if (!current) return;
      const posErr = len3(sub3(serverState.pos, current.pos));
      this.metrics.lastPosErrorM = posErr;
      if (posErr > this.metrics.maxPosErrorM) this.metrics.maxPosErrorM = posErr;
      if (posErr > RECONCILE_HARD_SNAP_M) {
        this.localWorld.setKartState(this.localKartId, this.mergeState(current, serverState));
        this.visualOffsetPos = { x: 0, y: 0, z: 0 };
        this.visualOffsetYaw = 0;
        this.metrics.hardSnapCount += 1;
      }
      return;
    }

    const ackedEntry = this.ring[idx]!;
    const posErr = len3(sub3(serverState.pos, ackedEntry.postState.pos));
    const yawDiff = this.wrapAngleRad(quatYaw(serverState.rot) - quatYaw(ackedEntry.postState.rot));
    const yawErrDeg = (Math.abs(yawDiff) * 180) / Math.PI;

    this.metrics.lastPosErrorM = posErr;
    if (posErr > this.metrics.maxPosErrorM) this.metrics.maxPosErrorM = posErr;

    // Discard acknowledged entries <= ackSeq
    const unacked = this.ring.slice(idx + 1);
    this.ring.splice(0, idx + 1);
    this.metrics.pendingInputs = this.ring.length;

    if (posErr <= RECONCILE_POS_THRESHOLD_M && yawErrDeg <= RECONCILE_YAW_THRESHOLD_DEG) {
      return;
    }

    const oldPose = this.localWorld.getKartState(this.localKartId);
    if (!oldPose) return;

    // Restore to authoritative server state at ackSeq and replay unacked inputs
    const restored = this.mergeState(ackedEntry.postState, serverState);
    this.localWorld.setKartState(this.localKartId, restored);

    for (const item of unacked) {
      this.localWorld.step({ [this.localKartId]: item.input }, FIXED_DT);
      this.localWorld.step({ [this.localKartId]: item.input }, FIXED_DT);
      const replayed = this.localWorld.getKartState(this.localKartId);
      if (replayed) {
        item.postState = replayed;
      }
    }

    const newPose = this.localWorld.getKartState(this.localKartId);
    if (!newPose) return;

    this.metrics.reconcileCount += 1;

    if (posErr > RECONCILE_HARD_SNAP_M) {
      // Large collision divergence -> snap cleanly
      this.visualOffsetPos = { x: 0, y: 0, z: 0 };
      this.visualOffsetYaw = 0;
      this.metrics.hardSnapCount += 1;
    } else {
      // Absorb delta into visual offset so camera smoothly converges at 14 Hz
      const rawDelta = sub3(oldPose.pos, newPose.pos);
      const totalOffset = {
        x: this.visualOffsetPos.x + rawDelta.x,
        y: this.visualOffsetPos.y + rawDelta.y,
        z: this.visualOffsetPos.z + rawDelta.z,
      };
      const offLen = len3(totalOffset);
      if (offLen > RECONCILE_HARD_SNAP_M) {
        const s = RECONCILE_HARD_SNAP_M / offLen;
        this.visualOffsetPos = { x: totalOffset.x * s, y: totalOffset.y * s, z: totalOffset.z * s };
      } else {
        this.visualOffsetPos = totalOffset;
      }
      this.visualOffsetYaw = clamp(
        this.visualOffsetYaw + this.wrapAngleRad(quatYaw(oldPose.rot) - quatYaw(newPose.rot)),
        -0.35,
        0.35
      );
    }
  }

  /**
   * Decays visual reconciliation offset exponentially at 14 Hz, capped at 2.5 m/s.
   */
  public stepVisualSmoothing(dt: number): void {
    const offLen = len3(this.visualOffsetPos);
    if (offLen > 1e-4) {
      const factor = 1 - Math.exp(-RECONCILE_DECAY_HZ * dt);
      const stepDist = Math.min(offLen * factor, RECONCILE_MAX_CORRECTION_MPS * dt);
      const remainRatio = Math.max(0, (offLen - stepDist) / offLen);
      this.visualOffsetPos.x *= remainRatio;
      this.visualOffsetPos.y *= remainRatio;
      this.visualOffsetPos.z *= remainRatio;
    } else {
      this.visualOffsetPos.x = 0;
      this.visualOffsetPos.y = 0;
      this.visualOffsetPos.z = 0;
    }

    const yawDecay = Math.exp(-RECONCILE_DECAY_HZ * dt);
    this.visualOffsetYaw *= yawDecay;
    if (Math.abs(this.visualOffsetYaw) < 1e-4) this.visualOffsetYaw = 0;
  }

  public getVisualSmoothedPose(rawPos: Vec3, rawRot: Quat): { pos: Vec3; rot: Quat } {
    const pos: Vec3 = {
      x: rawPos.x + this.visualOffsetPos.x,
      y: rawPos.y + this.visualOffsetPos.y,
      z: rawPos.z + this.visualOffsetPos.z,
    };
    if (Math.abs(this.visualOffsetYaw) < 1e-4) {
      return { pos, rot: rawRot };
    }
    const half = this.visualOffsetYaw * 0.5;
    const qOff: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    // qOff * rawRot
    const rot: Quat = {
      w: qOff.w * rawRot.w - qOff.y * rawRot.y,
      x: qOff.w * rawRot.x + qOff.y * rawRot.z,
      y: qOff.w * rawRot.y + qOff.y * rawRot.w,
      z: qOff.w * rawRot.z - qOff.y * rawRot.x,
    };
    return { pos, rot };
  }

  private mergeState(base: KartSnapshotState, srv: UnpackedKartState): KartSnapshotState {
    return {
      ...base,
      pos: { ...srv.pos },
      rot: { ...srv.rot },
      linvel: { ...srv.linvel },
      angvel: { ...srv.angvel },
      steerAngleRad: srv.steerAngleRad,
      prevLatG: srv.prevLatG,
      drivetrain: {
        ...base.drivetrain,
        engineRpm: srv.rpm,
        gear: srv.gear,
        rearAxleOmega: srv.rearAxleOmega,
        clutchEngagement: srv.clutchEngagement,
      },
    };
  }

  private wrapAngleRad(a: number): number {
    let x = a;
    while (x > Math.PI) x -= Math.PI * 2;
    while (x < -Math.PI) x += Math.PI * 2;
    return x;
  }
}
