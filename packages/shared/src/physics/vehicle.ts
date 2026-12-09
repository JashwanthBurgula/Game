import RAPIER from '@dimforge/rapier3d-compat';
import type { KartClassId, KartConfig, KartTuning } from '../karts/configs.js';
import { KART_CONFIGS } from '../karts/configs.js';
import {
  add3,
  clamp,
  cross3,
  dot3,
  len3,
  lerp,
  moveTowards,
  norm3,
  quatYaw,
  rotateVecByQuat,
  scale3,
  sub3,
  type Quat,
  type Vec3,
} from '../math/types.js';
import {
  createInitialDrivetrainState,
  stepDrivetrain,
  type DrivetrainState,
} from './drivetrain.js';
import { computeTireForces } from './pacejka.js';
import { getSurfaceProperties, type SurfaceType } from './surfaces.js';

export const PHYSICS_VERSION = '1.0.0';
export const FIXED_DT = 1 / 120;
export const GRAVITY_MPS2 = 9.81;
export const AIR_DENSITY_KG_M3 = 1.225;

export interface KartInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  shiftUp: boolean;
  shiftDown: boolean;
  nitro?: boolean;
}

export interface WheelTelemetry {
  name: 'FL' | 'FR' | 'RL' | 'RR';
  contact: boolean;
  surface: SurfaceType;
  normalLoadN: number;
  slipAngleDeg: number;
  slipRatio: number;
  lonForceN: number;
  latForceN: number;
  omegaRadS: number;
  spinAngleRad: number;
  steerAngleRad: number;
  suspensionCompressionM: number;
  tempC: number;
  wear: number;
  peakMu: number;
}

export interface KartTelemetry {
  speedMps: number;
  speedKmh: number;
  latG: number;
  lonG: number;
  rpm: number;
  gear: number;
  steerAngleDeg: number;
  brakeBiasFront: number;
  insideRearLift: boolean;
  revLimiterActive: boolean;
  slipstreamReduction: number;
  nitroCharge?: number;
  nitroActive?: boolean;
  wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry];
}

export interface KartSnapshotState {
  pos: Vec3;
  rot: Quat;
  linvel: Vec3;
  angvel: Vec3;
  steerAngleRad: number;
  prevLatG: number;
  drivetrain: DrivetrainState;
  wheelCompression: [number, number, number, number];
  wheelSpinAngle: [number, number, number, number];
  wheelTempC: [number, number, number, number];
  wheelWear: [number, number, number, number];
  prevShiftUp: boolean;
  prevShiftDown: boolean;
}

export type WeatherCondition = 'dry' | 'damp' | 'wet';

export type SurfaceQueryFn = (x: number, y: number, z: number, colliderHandle: number) => SurfaceType;

export interface GroundSample {
  groundY: number;
  normal: Vec3;
  surface: SurfaceType;
  barrierPenetrationM?: number;
  barrierInwardNormal?: Vec3;
  trackTangent?: Vec3;
}

export type GroundQueryFn = (x: number, y: number, z: number) => GroundSample;

let rapierInitPromise: Promise<void> | null = null;

/**
 * Idempotent Rapier WASM initialization usable in browser, Node server, and Vitest.
 */
export async function initPhysics(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init();
  }
  await rapierInitPromise;
}

export interface KartSpawnOptions {
  id: string;
  kartId: KartClassId;
  tuning?: Partial<KartTuning>;
  pos?: Vec3;
  yawRad?: number;
}

interface InternalKart {
  id: string;
  config: KartConfig;
  tuning: KartTuning;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  drivetrain: DrivetrainState;
  steerAngleRad: number;
  prevLatG: number;
  prevLonG: number;
  wheelCompression: [number, number, number, number];
  wheelSpinAngle: [number, number, number, number];
  wheelTempC: [number, number, number, number];
  wheelWear: [number, number, number, number];
  prevShiftUp: boolean;
  prevShiftDown: boolean;
  telemetry: KartTelemetry;
  slipstreamReduction: number;
  surfaceTimeAccum: number;
  nitroCharge: number;
  nitroActive: boolean;
}

export class KartWorld {
  public readonly world: RAPIER.World;
  private readonly karts = new Map<string, InternalKart>();
  private readonly colliderSurfaces = new Map<number, SurfaceType>();
  private surfaceQuery?: SurfaceQueryFn;
  private groundQuery?: GroundQueryFn;
  public weather: WeatherCondition = 'dry';
  public simTimeS = 0;

  constructor(surfaceQuery?: SurfaceQueryFn, groundQuery?: GroundQueryFn) {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY_MPS2, z: 0 });
    this.world.timestep = FIXED_DT;
    this.surfaceQuery = surfaceQuery;
    this.groundQuery = groundQuery;
  }

  public setSurfaceQuery(fn: SurfaceQueryFn): void {
    this.surfaceQuery = fn;
  }

  public setGroundQuery(fn: GroundQueryFn | undefined): void {
    this.groundQuery = fn;
  }

  public setWeather(weather: WeatherCondition): void {
    this.weather = weather;
  }

  public updateKartTuning(id: string, partial: Partial<KartTuning>): void {
    const k = this.karts.get(id);
    if (!k) return;
    k.tuning = { ...k.config.defaultTuning, ...k.tuning, ...partial };
  }

  public addStaticBox(
    halfExtents: Vec3,
    pos: Vec3,
    surface: SurfaceType = 'asphalt',
    restitution = 0.25,
    friction = 0.4
  ): RAPIER.Collider {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y, pos.z);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
      .setRestitution(restitution)
      .setFriction(friction);
    const collider = this.world.createCollider(colDesc, body);
    this.colliderSurfaces.set(collider.handle, surface);
    this.world.propagateModifiedBodyPositionsToColliders();
    this.world.updateSceneQueries();
    return collider;
  }

  public addStaticTrimesh(
    vertices: Float32Array,
    indices: Uint32Array,
    surface: SurfaceType = 'asphalt',
    restitution = 0.2,
    friction = 0.35
  ): RAPIER.Collider {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed();
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setRestitution(restitution)
      .setFriction(friction);
    const collider = this.world.createCollider(colDesc, body);
    this.colliderSurfaces.set(collider.handle, surface);
    this.world.propagateModifiedBodyPositionsToColliders();
    this.world.updateSceneQueries();
    return collider;
  }

  public addKart(opts: KartSpawnOptions): void {
    const config = KART_CONFIGS[opts.kartId];
    const tuning: KartTuning = { ...config.defaultTuning, ...opts.tuning };
    if (!config.hasFrontBrakes) {
      tuning.brakeBiasFront = 0;
    }

    const totalMass = config.chassisMassKg + config.driverMassKg;
    const pos = opts.pos ?? { x: 0, y: config.cogHeightM, z: 0 };
    const yaw = opts.yawRad ?? 0;
    const halfYaw = yaw * 0.5;
    const rot: Quat = { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) };

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation(rot)
      .setLinearDamping(0.0)
      .setAngularDamping(0.04)
      .setCanSleep(false)
      .setCcdEnabled(true);

    const body = this.world.createRigidBody(bodyDesc);

    // Realistic chassis box inertia tensor around CoG (0,0,0)
    const width = config.rearTrackM;
    const height = 0.32;
    const length = config.wheelbaseM + 0.45;
    const ix = (totalMass / 12) * (height * height + length * length);
    const iy = (totalMass / 12) * (width * width + length * length) * 0.85;
    const iz = (totalMass / 12) * (width * width + height * height);

    body.setAdditionalMassProperties(
      totalMass,
      { x: 0, y: 0, z: 0 },
      { x: ix, y: iy, z: iz },
      { x: 0, y: 0, z: 0, w: 1 },
      true
    );

    // Rounded chassis collider prevents sharp box corners snagging against curved barrier seams
    // Note: in Rapier roundCuboid, borderRadius adds to half-extents (total hy = 0.04 + 0.04 = 0.08 m)
    const colDesc = RAPIER.ColliderDesc.roundCuboid(
      width * 0.43,
      0.04,
      length * 0.46,
      0.04
    )
      .setTranslation(0, 0.02, -0.05)
      .setMass(0)
      .setRestitution(0.28)
      .setFriction(0.05);
    const collider = this.world.createCollider(colDesc, body);

    const eqComp = (totalMass * GRAVITY_MPS2) / (4 * config.wheelSpringK);
    const initWheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry] = [
      this.emptyWheel('FL', config.optimalTireTempC),
      this.emptyWheel('FR', config.optimalTireTempC),
      this.emptyWheel('RL', config.optimalTireTempC),
      this.emptyWheel('RR', config.optimalTireTempC),
    ];

    const kart: InternalKart = {
      id: opts.id,
      config,
      tuning,
      body,
      collider,
      drivetrain: createInitialDrivetrainState(config),
      steerAngleRad: 0,
      prevLatG: 0,
      prevLonG: 0,
      wheelCompression: [eqComp, eqComp, eqComp, eqComp],
      wheelSpinAngle: [0, 0, 0, 0],
      wheelTempC: [
        config.optimalTireTempC,
        config.optimalTireTempC,
        config.optimalTireTempC,
        config.optimalTireTempC,
      ],
      wheelWear: [0, 0, 0, 0],
      prevShiftUp: false,
      prevShiftDown: false,
      slipstreamReduction: 0,
      surfaceTimeAccum: 0,
      nitroCharge: 1.0,
      nitroActive: false,
      telemetry: {
        speedMps: 0,
        speedKmh: 0,
        latG: 0,
        lonG: 0,
        rpm: config.idleRpm,
        gear: 1,
        steerAngleDeg: 0,
        brakeBiasFront: tuning.brakeBiasFront,
        insideRearLift: false,
        revLimiterActive: false,
        slipstreamReduction: 0,
        nitroCharge: 1.0,
        nitroActive: false,
        wheels: initWheels,
      },
    };

    this.karts.set(opts.id, kart);
  }

  public removeKart(id: string): void {
    const k = this.karts.get(id);
    if (!k) return;
    this.world.removeRigidBody(k.body);
    this.karts.delete(id);
  }

  public setKartTuning(id: string, tuning: Partial<KartTuning>): void {
    const k = this.karts.get(id);
    if (!k) return;
    k.tuning = { ...k.tuning, ...tuning };
    if (!k.config.hasFrontBrakes) {
      k.tuning.brakeBiasFront = 0;
    }
    k.telemetry.brakeBiasFront = k.tuning.brakeBiasFront;
  }

  public getKartState(id: string): KartSnapshotState | null {
    const k = this.karts.get(id);
    if (!k) return null;
    const t = k.body.translation();
    const r = k.body.rotation();
    const lv = k.body.linvel();
    const av = k.body.angvel();
    return {
      pos: { x: t.x, y: t.y, z: t.z },
      rot: { x: r.x, y: r.y, z: r.z, w: r.w },
      linvel: { x: lv.x, y: lv.y, z: lv.z },
      angvel: { x: av.x, y: av.y, z: av.z },
      steerAngleRad: k.steerAngleRad,
      prevLatG: k.prevLatG,
      drivetrain: { ...k.drivetrain },
      wheelCompression: [...k.wheelCompression] as [number, number, number, number],
      wheelSpinAngle: [...k.wheelSpinAngle] as [number, number, number, number],
      wheelTempC: [...k.wheelTempC] as [number, number, number, number],
      wheelWear: [...k.wheelWear] as [number, number, number, number],
      prevShiftUp: k.prevShiftUp,
      prevShiftDown: k.prevShiftDown,
    };
  }

  public setKartState(id: string, snap: KartSnapshotState): void {
    const k = this.karts.get(id);
    if (!k) return;
    k.body.setTranslation(snap.pos, true);
    k.body.setRotation(snap.rot, true);
    k.body.setLinvel(snap.linvel, true);
    k.body.setAngvel(snap.angvel, true);
    k.body.resetForces(true);
    k.body.resetTorques(true);
    k.steerAngleRad = snap.steerAngleRad;
    k.prevLatG = snap.prevLatG;
    k.drivetrain = { ...snap.drivetrain };
    k.wheelCompression = [...snap.wheelCompression];
    k.wheelSpinAngle = [...snap.wheelSpinAngle];
    k.wheelTempC = [...snap.wheelTempC];
    k.wheelWear = [...snap.wheelWear];
    k.prevShiftUp = snap.prevShiftUp;
    k.prevShiftDown = snap.prevShiftDown;
    this.world.propagateModifiedBodyPositionsToColliders();
    this.world.updateSceneQueries();
    // Refresh Rapier's world-space inverse inertia tensor for the restored quaternion without advancing time
    const prevDt = this.world.timestep;
    this.world.timestep = 0;
    this.world.step();
    this.world.timestep = prevDt;
  }

  /**
   * Applies lightweight wheel-to-wheel separation/bump impulse without resetting Rapier caches.
   */
  public nudgeKart(id: string, deltaPos: Vec3, deltaVel: Vec3): void {
    const k = this.karts.get(id);
    if (!k) return;
    if (deltaPos.x !== 0 || deltaPos.y !== 0 || deltaPos.z !== 0) {
      const t = k.body.translation();
      k.body.setTranslation({ x: t.x + deltaPos.x, y: t.y + deltaPos.y, z: t.z + deltaPos.z }, true);
    }
    if (deltaVel.x !== 0 || deltaVel.y !== 0 || deltaVel.z !== 0) {
      const lv = k.body.linvel();
      k.body.setLinvel({ x: lv.x + deltaVel.x, y: lv.y + deltaVel.y, z: lv.z + deltaVel.z }, true);
    }
  }

  public getKartTelemetry(id: string): KartTelemetry | null {
    return this.karts.get(id)?.telemetry ?? null;
  }

  public getKartPose(id: string): { pos: Vec3; rot: Quat; linvel: Vec3; angvel: Vec3 } | null {
    const k = this.karts.get(id);
    if (!k) return null;
    const t = k.body.translation();
    const r = k.body.rotation();
    const lv = k.body.linvel();
    const av = k.body.angvel();
    return {
      pos: { x: t.x, y: t.y, z: t.z },
      rot: { x: r.x, y: r.y, z: r.z, w: r.w },
      linvel: { x: lv.x, y: lv.y, z: lv.z },
      angvel: { x: av.x, y: av.y, z: av.z },
    };
  }

  public getKartIds(): string[] {
    return Array.from(this.karts.keys());
  }

  /**
   * Advances all karts and the Rapier rigid-body world by one 120 Hz fixed step.
   */
  public step(inputs: Record<string, KartInput>, dt = FIXED_DT): void {
    this.updateSlipstream();

    for (const [id, kart] of this.karts) {
      const input = inputs[id] ?? {
        throttle: 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
      };
      this.stepSingleKart(kart, input, dt);
    }

    this.world.timestep = dt;
    this.world.step();
    this.simTimeS += dt;
  }

  private updateSlipstream(): void {
    const ids = Array.from(this.karts.keys());
    for (const id of ids) {
      const follower = this.karts.get(id)!;
      if (ids.length <= 1) {
        follower.slipstreamReduction = 0;
        continue;
      }
      const fPos = follower.body.translation();
      const fFwd = rotateVecByQuat({ x: 0, y: 0, z: -1 }, follower.body.rotation());
      let bestDraft = 0;

      for (const otherId of ids) {
        if (otherId === id) continue;
        const leader = this.karts.get(otherId)!;
        const lPos = leader.body.translation();
        const toLeader = sub3(lPos, fPos);
        const dist = len3(toLeader);
        if (dist < 1.3 || dist > 14.0) continue;
        const dir = scale3(toLeader, 1 / dist);
        const alignment = dot3(fFwd, dir);
        if (alignment > 0.94) {
          const distFactor = 1 - clamp((dist - 1.5) / 12.5, 0, 1);
          const draft = 0.26 * distFactor * ((alignment - 0.94) / 0.06);
          if (draft > bestDraft) bestDraft = draft;
        }
      }
      follower.slipstreamReduction = bestDraft;
    }
  }

  private stepSingleKart(kart: InternalKart, input: KartInput, dt: number): void {
    const { config, tuning, body } = kart;
    body.resetForces(true);
    body.resetTorques(true);

    const pos = body.translation();
    const rot = body.rotation();
    const linvel = body.linvel();
    const angvel = body.angvel();

    const totalMass = config.chassisMassKg + config.driverMassKg;
    const speedMps = len3(linvel);
    const localUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, rot);
    const localFwd = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rot);
    const localRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, rot);
    const forwardSpeed = dot3(linvel, localFwd);

    // 1. Speed-sensitive steering limit & caster self-aligning countersteer
    const speedRatio = clamp(speedMps / 30, 0, 1);
    const steerRate = lerp(config.steerRateBaseRadS, config.steerRateHighSpeedRadS, speedRatio);
    const steerLimitScale = clamp(lerp(1.0, 0.26, clamp((speedMps - 6) / 27, 0, 1)), 0.25, 1.0);
    const maxSteerAtSpeed = config.maxSteerRad * steerLimitScale;
    const latVel = dot3(linvel, localRight);
    const rawBeta = speedMps > 4.0 ? Math.atan2(latVel, Math.max(2.0, Math.abs(forwardSpeed))) : 0;
    const excessBeta = Math.abs(rawBeta) > 0.09 ? Math.sign(rawBeta) * (Math.abs(rawBeta) - 0.09) : 0;
    const casterScale = clamp(tuning.casterDeg / 12, 0.6, 1.3);
    const countersteerAssist = clamp(excessBeta * 0.48 * casterScale, -0.16, 0.16);
    const targetSteer = clamp(
      input.steer * maxSteerAtSpeed + countersteerAssist,
      -maxSteerAtSpeed,
      maxSteerAtSpeed
    );
    kart.steerAngleRad = moveTowards(kart.steerAngleRad, targetSteer, steerRate * dt);

    // 2. Drivetrain step (edge-triggered shifts)
    const shiftUpEdge = input.shiftUp && !kart.prevShiftUp;
    const shiftDownEdge = input.shiftDown && !kart.prevShiftDown;
    kart.prevShiftUp = input.shiftUp;
    kart.prevShiftDown = input.shiftDown;

    const dtResult = stepDrivetrain(
      kart.drivetrain,
      config,
      tuning,
      clamp(input.throttle, 0, 1),
      shiftUpEdge,
      shiftDownEdge,
      dt
    );

    // 3. Wheel mount geometry (CoG-centered)
    const effectiveRearBias = clamp(
      config.cogRearBias + tuning.seatOffsetZ / config.wheelbaseM,
      0.44,
      0.68
    );
    const frontZ = -effectiveRearBias * config.wheelbaseM;
    const rearZ = (1 - effectiveRearBias) * config.wheelbaseM;
    const halfFrontTrack = tuning.frontTrackWidthM * 0.5;
    const halfRearTrack = tuning.rearTrackWidthM * 0.5;
    const eqComp = (totalMass * GRAVITY_MPS2) / (4 * config.wheelSpringK);

    const mountYFront = config.restSuspensionM - eqComp + config.frontWheelRadiusM - config.cogHeightM;
    const mountYRear = config.restSuspensionM - eqComp + config.rearWheelRadiusM - config.cogHeightM;

    const mounts: ReadonlyArray<{
      idx: 0 | 1 | 2 | 3;
      name: 'FL' | 'FR' | 'RL' | 'RR';
      local: Vec3;
      radius: number;
      isFront: boolean;
      isLeft: boolean;
    }> = [
      { idx: 0, name: 'FL', local: { x: -halfFrontTrack, y: mountYFront, z: frontZ }, radius: config.frontWheelRadiusM, isFront: true, isLeft: true },
      { idx: 1, name: 'FR', local: { x: halfFrontTrack, y: mountYFront, z: frontZ }, radius: config.frontWheelRadiusM, isFront: true, isLeft: false },
      { idx: 2, name: 'RL', local: { x: -halfRearTrack, y: mountYRear, z: rearZ }, radius: config.rearWheelRadiusM, isFront: false, isLeft: true },
      { idx: 3, name: 'RR', local: { x: halfRearTrack, y: mountYRear, z: rearZ }, radius: config.rearWheelRadiusM, isFront: false, isLeft: false },
    ];

    // Ackermann + toe angles for front wheels (positive steer = turning right = +X steer angle)
    const toeRad = (tuning.toeFrontDeg * Math.PI) / 180;
    const [flSteer, frSteer] = this.computeAckermannAngles(
      kart.steerAngleRad,
      config.wheelbaseM,
      tuning.frontTrackWidthM,
      config.ackermannFactor,
      toeRad
    );

    const rayDir = scale3(localUp, -1);
    const downDirWorld = rayDir;

    // 4. Raycast each wheel & compute suspension normal loads
    const wheelContacts: Array<{
      hit: boolean;
      point: Vec3;
      normal: Vec3;
      surface: SurfaceType;
      normalLoadN: number;
      compression: number;
      steerRad: number;
    }> = [];

    // Chassis-flex caster jacking + rear axle stiffness inside-rear unload (in meters of vertical wheel jacking)
    // Steer > 0 (turning right): outside is LEFT (-X), inside is RIGHT (+X).
    // Steer < 0 (turning left): outside is RIGHT (+X), inside is LEFT (-X).
    const casterFactor = Math.sin((tuning.casterDeg * Math.PI) / 180);
    // Inside-rear chassis jacking activates progressively on deep loaded turn-in (> ~6 deg wheel angle)
    const steerFrac = clamp((Math.abs(kart.steerAngleRad) - 0.105) / Math.max(0.05, config.maxSteerRad * 0.16), 0, 1.45);
    const latGMag = Math.abs(kart.prevLatG);
    const jackHeightM =
      steerFrac *
      casterFactor *
      (0.60 + 1.05 * clamp(latGMag, 0, 1.8)) *
      config.chassisTorsionalFlex *
      (0.45 + 0.55 * tuning.rearAxleStiffness) *
      0.078;

    const turningRight = kart.steerAngleRad > 0.01;
    const turningLeft = kart.steerAngleRad < -0.01;

    for (const m of mounts) {
      const worldMount = add3(pos, rotateVecByQuat(m.local, rot));
      const maxToi = config.restSuspensionM + m.radius + 0.015;

      let steerRad = 0;
      if (m.idx === 0) steerRad = flSteer;
      if (m.idx === 1) steerRad = frSteer;

      let jackOffsetM = 0;
      if (turningRight || turningLeft) {
        const isOutside = (turningRight && m.isLeft) || (turningLeft && !m.isLeft);
        if (!m.isFront) {
          jackOffsetM = isOutside ? jackHeightM * 0.32 : -jackHeightM;
        } else {
          jackOffsetM = isOutside ? jackHeightM * 0.55 : -jackHeightM * 0.22;
        }
      }

      let hitValid = false;
      let hitToi = maxToi;
      let hitPoint: Vec3 = { x: worldMount.x, y: worldMount.y - m.radius, z: worldMount.z };
      let normal: Vec3 = { x: 0, y: 1, z: 0 };
      let surface: SurfaceType = 'asphalt';

      if (this.groundQuery) {
        // Fast analytical track ground sampler (skips heavy Rapier floor-trimesh raycasts -> 20x faster!)
        const gs = this.groundQuery(worldMount.x, worldMount.y, worldMount.z);
        const denom = Math.max(0.25, -downDirWorld.y);
        const toi = (worldMount.y - gs.groundY) / denom;
        if (toi >= -0.35 && toi <= config.restSuspensionM + m.radius + jackOffsetM) {
          hitValid = true;
          hitToi = clamp(toi, 0.005, config.restSuspensionM + m.radius + jackOffsetM);
          hitPoint = { x: worldMount.x, y: gs.groundY, z: worldMount.z };
          normal = norm3(gs.normal);
          surface = this.applyWeatherToSurface(hitPoint, gs.surface);
        }
      } else {
        const ray = new RAPIER.Ray(worldMount, downDirWorld);
        const hit = this.world.castRayAndGetNormal(
          ray,
          maxToi,
          true,
          undefined,
          undefined,
          undefined,
          body
        );
        if (hit && hit.timeOfImpact <= config.restSuspensionM + m.radius + jackOffsetM) {
          hitValid = true;
          hitToi = hit.timeOfImpact;
          hitPoint = add3(worldMount, scale3(downDirWorld, hit.timeOfImpact));
          normal = norm3(hit.normal);
          surface = this.resolveSurface(hitPoint, hit.collider.handle);
        }
      }

      if (!hitValid) {
        kart.wheelCompression[m.idx] = 0;
        wheelContacts.push({
          hit: false,
          point: add3(worldMount, scale3(downDirWorld, m.radius)),
          normal: { x: 0, y: 1, z: 0 },
          surface: 'asphalt',
          normalLoadN: 0,
          compression: 0,
          steerRad,
        });
        continue;
      }

      const comp = clamp(
        config.restSuspensionM + m.radius - hitToi + jackOffsetM,
        0,
        config.restSuspensionM * 1.6
      );
      const compVel = (comp - kart.wheelCompression[m.idx]!) / dt;
      kart.wheelCompression[m.idx] = comp;

      const normalForce = Math.max(0, comp * config.wheelSpringK + compVel * config.wheelDamperC);

      // Apply suspension force along ground normal at wheel mount
      if (normalForce > 0) {
        body.addForceAtPoint(scale3(normal, normalForce), worldMount, true);
      }

      wheelContacts.push({
        hit: true,
        point: hitPoint,
        normal,
        surface,
        normalLoadN: normalForce,
        compression: comp,
        steerRad,
      });
    }

    // 5. Tire forces & wheel spin dynamics
    let totalLatForceN = 0;
    let totalLonForceN = 0;
    let rearTireReactionTorqueNm = 0;
    const brakeInput = clamp(input.brake, 0, 1);
    const frontBrakeShare = config.hasFrontBrakes ? tuning.brakeBiasFront : 0;
    const rearBrakeShare = config.hasFrontBrakes ? 1 - tuning.brakeBiasFront : 1.0;

    kart.surfaceTimeAccum += dt;
    const telemetryWheels: WheelTelemetry[] = [];

    for (const m of mounts) {
      const wc = wheelContacts[m.idx]!;
      const surf = getSurfaceProperties(wc.surface);

      const wheelOmega = m.isFront
        ? (m.isLeft ? kart.drivetrain.frontWheelOmegaL : kart.drivetrain.frontWheelOmegaR)
        : kart.drivetrain.rearAxleOmega;

      if (!wc.hit || wc.normalLoadN <= 1.0) {
        // Airborne / lifted inside rear wheel
        if (m.isFront) {
          const fBrake = brakeInput * config.maxBrakeTorqueFrontNm * 0.5 * frontBrakeShare;
          const nextOmega = this.integrateWheelBrakeOnly(wheelOmega, 0, fBrake, 0.018, dt);
          if (m.isLeft) kart.drivetrain.frontWheelOmegaL = nextOmega;
          else kart.drivetrain.frontWheelOmegaR = nextOmega;
        }
        kart.wheelSpinAngle[m.idx] = (kart.wheelSpinAngle[m.idx]! + wheelOmega * dt) % (Math.PI * 2);

        telemetryWheels.push({
          name: m.name,
          contact: wc.hit,
          surface: wc.surface,
          normalLoadN: wc.normalLoadN,
          slipAngleDeg: 0,
          slipRatio: 0,
          lonForceN: 0,
          latForceN: 0,
          omegaRadS: wheelOmega,
          spinAngleRad: kart.wheelSpinAngle[m.idx]!,
          steerAngleRad: wc.steerRad,
          suspensionCompressionM: wc.compression,
          tempC: kart.wheelTempC[m.idx]!,
          wear: kart.wheelWear[m.idx]!,
          peakMu: 0,
        });
        continue;
      }

      // Compute wheel forward & right vectors in the contact plane
      // Positive steerRad turns front toward +X (right), so rotate localFwd around localUp by -steerRad
      const cosS = Math.cos(wc.steerRad);
      const sinS = Math.sin(wc.steerRad);
      const wheelFwdUnproj = add3(scale3(localFwd, cosS), scale3(localRight, sinS));
      const wheelFwd = norm3(sub3(wheelFwdUnproj, scale3(wc.normal, dot3(wheelFwdUnproj, wc.normal))));
      const wheelRight = norm3(cross3(wheelFwd, wc.normal));

      // Velocity of contact patch
      const rVec = sub3(wc.point, pos);
      const velAtPatch = add3(linvel, cross3(angvel, rVec));
      const vLon = dot3(velAtPatch, wheelFwd);
      const vLat = dot3(velAtPatch, wheelRight);

      // Slip angle & slip ratio
      const speedPatch = Math.hypot(vLon, vLat);
      const lowSpeedBlend = clamp(speedPatch / 0.8, 0, 1);
      const slipAngleRad = lowSpeedBlend * Math.atan2(vLat, Math.max(Math.abs(vLon), 0.75));

      const vRim = wheelOmega * m.radius;
      const denom = Math.max(Math.abs(vLon), 1.4);
      const slipRatio = (vRim - vLon) / denom;

      // Signed effective camber
      const camberSigned = m.isLeft ? tuning.camberFrontDeg : -tuning.camberFrontDeg;

      // Staggered kart tires: wider rear slicks boost lateral grip & cornering stiffness while keeping straight-line launch exact
      const nominalMu = config.tireNominalMu * (m.isFront ? 0.98 : 1.02);
      const latStiffnessScale = m.isFront ? 0.92 : 1.28;
      const latGripScale = m.isFront ? 0.98 : 1.20;

      const tireOut = computeTireForces({
        normalLoadN: wc.normalLoadN,
        slipRatio,
        slipAngleRad,
        surfaceGrip: surf.gripMultiplier,
        nominalMu,
        loadSensitivity: config.tireLoadSensitivity,
        pacejkaB: config.pacejkaB,
        pacejkaC: config.pacejkaC,
        pacejkaE: config.pacejkaE,
        tireTempC: kart.wheelTempC[m.idx]!,
        optimalTempC: config.optimalTireTempC,
        tireWear: kart.wheelWear[m.idx]!,
        pressurePsi: m.isFront ? tuning.tirePressureFrontPsi : tuning.tirePressureRearPsi,
        camberDeg: m.isFront ? camberSigned : 0,
        latStiffnessScale,
        latGripScale,
      });

      // Rolling resistance + smooth low-speed stop friction
      const rollResMag = wc.normalLoadN * surf.rollingResistance;
      const rollForceN = -Math.sign(vLon || 0) * rollResMag * clamp(Math.abs(vLon) / 0.4, 0, 1);

      // Low-speed lateral anti-creep damping when nearly stationary
      let latForceN = tireOut.latForceN;
      if (speedPatch < 0.6 && Math.abs(input.throttle) < 0.05) {
        latForceN = -vLat * wc.normalLoadN * 0.25;
      }

      const lonForceN = tireOut.lonForceN + rollForceN;

      // Apply forces at roll-center height (85% of CoG height below CoG) for authentic weight transfer without unreal tip-over
      const forcePoint = add3(pos, scale3(localUp, -config.cogHeightM * 0.82));
      const wheelForcePoint = add3(forcePoint, rotateVecByQuat({ x: m.local.x, y: 0, z: m.local.z }, rot));

      const worldForce = add3(scale3(wheelFwd, lonForceN), scale3(wheelRight, latForceN));
      body.addForceAtPoint(worldForce, wheelForcePoint, true);

      totalLonForceN += dot3(worldForce, localFwd);
      totalLatForceN += dot3(worldForce, localRight);

      // Update wheel rotational velocity with implicit damping only when free-rolling
      const kSlipWheel =
        (wc.normalLoadN * tireOut.peakMu * config.pacejkaB * 0.8 * m.radius * m.radius) / denom;
      if (m.isFront) {
        const reactionTorque = -tireOut.lonForceN * m.radius;
        const fBrake = brakeInput * config.maxBrakeTorqueFrontNm * 0.5 * frontBrakeShare;
        const frontInertia = fBrake > 0.01 ? 0.022 : 0.022 + dt * kSlipWheel;
        const nextOmega = this.integrateWheelBrakeOnly(
          wheelOmega,
          reactionTorque,
          fBrake,
          frontInertia,
          dt
        );
        if (m.isLeft) kart.drivetrain.frontWheelOmegaL = nextOmega;
        else kart.drivetrain.frontWheelOmegaR = nextOmega;
      } else {
        rearTireReactionTorqueNm += -tireOut.lonForceN * m.radius;
      }

      // Thermal & wear evolution
      const workHeat = (Math.abs(tireOut.lonForceN * (vRim - vLon)) + Math.abs(tireOut.latForceN * vLat)) * 0.00018;
      const cooling = (kart.wheelTempC[m.idx]! - 24) * 0.015;
      kart.wheelTempC[m.idx] = clamp(kart.wheelTempC[m.idx]! + (workHeat - cooling) * dt, 20, 125);
      kart.wheelWear[m.idx] = clamp(kart.wheelWear[m.idx]! + tireOut.combinedUtilization * speedPatch * 1.2e-6 * dt, 0, 1);

      kart.wheelSpinAngle[m.idx] = (kart.wheelSpinAngle[m.idx]! + wheelOmega * dt) % (Math.PI * 2);

      telemetryWheels.push({
        name: m.name,
        contact: true,
        surface: wc.surface,
        normalLoadN: wc.normalLoadN,
        slipAngleDeg: (slipAngleRad * 180) / Math.PI,
        slipRatio,
        lonForceN,
        latForceN,
        omegaRadS: wheelOmega,
        spinAngleRad: kart.wheelSpinAngle[m.idx]!,
        steerAngleRad: wc.steerRad,
        suspensionCompressionM: wc.compression,
        tempC: kart.wheelTempC[m.idx]!,
        wear: kart.wheelWear[m.idx]!,
        peakMu: tireOut.peakMu,
      });
    }

    // 6. Integrate Solid Rear Axle (RL + RR coupled together!) + controlled reverse when stopped
    const rearAxleInertia = 0.055;
    const reflectedEngineInertia =
      kart.drivetrain.clutchEngagement > 0.96
        ? config.engineInertiaKgM2 * dtResult.totalGearRatio * dtResult.totalGearRatio
        : 0;
    const effectiveAxleInertia = rearAxleInertia + reflectedEngineInertia;
    const rearBrakeTorque = brakeInput * config.maxBrakeTorqueRearNm * rearBrakeShare;

    const reversing =
      brakeInput > 0.35 &&
      input.throttle < 0.05 &&
      forwardSpeed < 0.12 &&
      forwardSpeed > -3.6;

    const nitroRequested = Boolean(input.nitro);
    const canNitro =
      nitroRequested &&
      kart.nitroCharge > 0.04 &&
      input.brake < 0.3 &&
      speedMps > 1.2;
    if (canNitro) {
      kart.nitroActive = true;
      kart.nitroCharge = clamp(kart.nitroCharge - dt * 0.36, 0, 1);
      body.addForce(scale3(localFwd, 210 * clamp(input.throttle + 0.35, 0.35, 1)), true);
    } else {
      kart.nitroActive = false;
      const regenRate = input.brake > 0.2 ? 0.24 : 0.14;
      kart.nitroCharge = clamp(kart.nitroCharge + dt * regenRate, 0, 1);
    }
    const nitroDriveMult = kart.nitroActive ? 1.26 : 1.0;

    if (reversing) {
      const revTorque = -95 * brakeInput;
      kart.drivetrain.rearAxleOmega = this.integrateSolidAxle(
        kart.drivetrain.rearAxleOmega,
        revTorque + rearTireReactionTorqueNm,
        0,
        effectiveAxleInertia,
        dt
      );
    } else {
      kart.drivetrain.rearAxleOmega = this.integrateSolidAxle(
        kart.drivetrain.rearAxleOmega,
        dtResult.driveTorqueAtAxleNm * nitroDriveMult + rearTireReactionTorqueNm,
        rearBrakeTorque,
        effectiveAxleInertia,
        dt
      );

      // Prevent backward rolling when braking from standstill
      if (brakeInput > 0.1 && Math.abs(forwardSpeed) < 0.25 && input.throttle < 0.05) {
        kart.drivetrain.rearAxleOmega = 0;
        kart.drivetrain.frontWheelOmegaL = 0;
        kart.drivetrain.frontWheelOmegaR = 0;
      }
    }

    // Progressive yaw-rate stabilization above ~6.3 deg sideslip keeps high-speed turns planted on rails
    if (speedMps > 5.0 && Math.abs(rawBeta) > 0.11) {
      const spinStrength = clamp((Math.abs(rawBeta) - 0.11) * 4.5, 0, 1);
      body.addTorque({ x: 0, y: -angvel.y * totalMass * 0.24 * spinStrength, z: 0 }, true);
    }

    // Floor clamp + elastic low-friction barrier deflection (prevents wall-wedging & trapping)
    if (this.groundQuery) {
      const cGs = this.groundQuery(pos.x, pos.y, pos.z);
      let nextPos = pos;
      let nextVel = linvel;
      let posChanged = false;
      let velChanged = false;

      const minChassisY = cGs.groundY + 0.085;
      if (nextPos.y < minChassisY) {
        nextPos = { x: nextPos.x, y: minChassisY, z: nextPos.z };
        posChanged = true;
        if (nextVel.y < 0) {
          nextVel = { x: nextVel.x, y: 0, z: nextVel.z };
          velChanged = true;
        }
      }

      if (cGs.barrierPenetrationM && cGs.barrierPenetrationM > 0 && cGs.barrierInwardNormal) {
        const inN = cGs.barrierInwardNormal;
        const pen = cGs.barrierPenetrationM;
        const pushDist = Math.min(pen, 0.95) * 0.45 + Math.max(0, pen - 0.28);
        if (pushDist > 0.001) {
          nextPos = {
            x: nextPos.x + inN.x * pushDist,
            y: nextPos.y,
            z: nextPos.z + inN.z * pushDist,
          };
          posChanged = true;
        }

        const vInward = dot3(nextVel, inN);
        const tangentVel = sub3(nextVel, scale3(inN, vInward));
        const minEscapeV = clamp(speedMps * 0.22, 1.35, 3.8);
        const targetInward = vInward < minEscapeV ? Math.max(minEscapeV, -vInward * 0.36) : vInward;
        nextVel = add3(scale3(tangentVel, 0.975), scale3(inN, targetInward));
        velChanged = true;

        // Un-wedge kart yaw toward track flow / inward exit (cross3(localFwd, desired).y matches Rapier +Y angvel sign)
        const desiredHeading = cGs.trackTangent
          ? norm3(add3(cGs.trackTangent, scale3(inN, 0.45)))
          : inN;
        const alignCrossY = localFwd.z * desiredHeading.x - localFwd.x * desiredHeading.z;
        body.setAngvel(
          {
            x: angvel.x * 0.85,
            y: lerp(angvel.y, clamp(alignCrossY * 3.8, -2.2, 2.2), clamp(pen * 2.5, 0.15, 0.65)),
            z: angvel.z * 0.85,
          },
          true
        );
      }

      if (posChanged) body.setTranslation(nextPos, true);
      if (velChanged) body.setLinvel(nextVel, true);
    }

    // 7. Aerodynamic drag & downforce
    if (speedMps > 0.05) {
      const dragMag =
        0.5 *
        AIR_DENSITY_KG_M3 *
        config.cd *
        config.frontalAreaM2 *
        (1 - kart.slipstreamReduction) *
        speedMps *
        speedMps;
      const dragDir = scale3(linvel, -1 / speedMps);
      body.addForce(scale3(dragDir, dragMag), true);

      const downforceMag =
        0.5 * AIR_DENSITY_KG_M3 * config.clDownforce * config.frontalAreaM2 * speedMps * speedMps;
      body.addForce(scale3(localUp, -downforceMag), true);
    }

    // Update telemetry
    const latG = totalLatForceN / (totalMass * GRAVITY_MPS2);
    const lonG = totalLonForceN / (totalMass * GRAVITY_MPS2);
    kart.prevLatG = lerp(kart.prevLatG, latG, 1 - Math.exp(-30 * dt));
    kart.prevLonG = lerp(kart.prevLonG, lonG, 1 - Math.exp(-30 * dt));

    const rlLoad = telemetryWheels[2]!.normalLoadN;
    const rrLoad = telemetryWheels[3]!.normalLoadN;
    const insideRearLift =
      (turningRight && rrLoad < 15) || (turningLeft && rlLoad < 15);

    kart.telemetry = {
      speedMps,
      speedKmh: speedMps * 3.6,
      latG: kart.prevLatG,
      lonG: kart.prevLonG,
      rpm: kart.drivetrain.engineRpm,
      gear: kart.drivetrain.gear,
      steerAngleDeg: (kart.steerAngleRad * 180) / Math.PI,
      brakeBiasFront: tuning.brakeBiasFront,
      insideRearLift,
      revLimiterActive: dtResult.revLimiterActive,
      slipstreamReduction: kart.slipstreamReduction,
      nitroCharge: kart.nitroCharge,
      nitroActive: kart.nitroActive,
      wheels: telemetryWheels as [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry],
    };
  }

  private integrateWheelBrakeOnly(
    omega: number,
    tireTorqueNm: number,
    brakeTorqueNm: number,
    inertia: number,
    dt: number
  ): number {
    if (brakeTorqueNm <= 0.01) {
      return omega + (tireTorqueNm / inertia) * dt;
    }
    const netNoBrake = omega + (tireTorqueNm / inertia) * dt;
    if (Math.abs(netNoBrake) < 0.05 && brakeTorqueNm > Math.abs(tireTorqueNm)) {
      return 0;
    }
    const brakeSign = Math.sign(netNoBrake || omega || 1);
    const maxBrakeDelta = (brakeTorqueNm / inertia) * dt;
    if (Math.abs(netNoBrake) <= maxBrakeDelta) {
      return 0;
    }
    return netNoBrake - brakeSign * maxBrakeDelta;
  }

  private integrateSolidAxle(
    omega: number,
    netDrivePlusTireTorqueNm: number,
    brakeTorqueNm: number,
    inertia: number,
    dt: number
  ): number {
    const nextNoBrake = omega + (netDrivePlusTireTorqueNm / inertia) * dt;
    if (brakeTorqueNm <= 0.01) {
      return nextNoBrake;
    }
    if (Math.abs(nextNoBrake) < 0.05 && brakeTorqueNm > Math.abs(netDrivePlusTireTorqueNm)) {
      return 0;
    }
    const brakeSign = Math.sign(nextNoBrake || omega || 1);
    const maxBrakeDelta = (brakeTorqueNm / inertia) * dt;
    if (Math.abs(nextNoBrake) <= maxBrakeDelta) {
      return 0;
    }
    return nextNoBrake - brakeSign * maxBrakeDelta;
  }

  private computeAckermannAngles(
    centerSteerRad: number,
    wheelbase: number,
    track: number,
    ackermannFactor: number,
    toeRad: number
  ): [number, number] {
    if (Math.abs(centerSteerRad) < 1e-4) {
      return [toeRad, -toeRad];
    }
    const turnSign = Math.sign(centerSteerRad);
    const absSteer = Math.abs(centerSteerRad);
    const R = wheelbase / Math.tan(absSteer);
    const innerAck = Math.atan(wheelbase / Math.max(0.2, R - track * 0.5));
    const outerAck = Math.atan(wheelbase / (R + track * 0.5));

    const inner = lerp(absSteer, innerAck, ackermannFactor) * turnSign;
    const outer = lerp(absSteer, outerAck, ackermannFactor) * turnSign;

    // turnSign > 0 => turning right => FR is inner, FL is outer
    if (turnSign > 0) {
      return [outer + toeRad, inner - toeRad];
    }
    return [inner + toeRad, outer - toeRad];
  }

  private applyWeatherToSurface(point: Vec3, base: SurfaceType): SurfaceType {
    if (this.weather === 'wet' && (base === 'asphalt' || base === 'painted_line')) {
      const puddleNoise = Math.sin(point.x * 0.27) * Math.cos(point.z * 0.23);
      return puddleNoise > 0.78 ? 'puddle' : 'wet_asphalt';
    }
    if (this.weather === 'damp' && base === 'asphalt') {
      const dampPatch = Math.sin(point.x * 0.19 + point.z * 0.17);
      return dampPatch > 0.55 ? 'wet_asphalt' : 'asphalt';
    }
    return base;
  }

  private resolveSurface(point: Vec3, colliderHandle: number): SurfaceType {
    const base = this.surfaceQuery
      ? this.surfaceQuery(point.x, point.y, point.z, colliderHandle)
      : (this.colliderSurfaces.get(colliderHandle) ?? 'asphalt');
    return this.applyWeatherToSurface(point, base);
  }

  private emptyWheel(name: 'FL' | 'FR' | 'RL' | 'RR', tempC: number): WheelTelemetry {
    return {
      name,
      contact: false,
      surface: 'asphalt',
      normalLoadN: 0,
      slipAngleDeg: 0,
      slipRatio: 0,
      lonForceN: 0,
      latForceN: 0,
      omegaRadS: 0,
      spinAngleRad: 0,
      steerAngleRad: 0,
      suspensionCompressionM: 0,
      tempC,
      wear: 0,
      peakMu: 0,
    };
  }

  public getKartYaw(id: string): number {
    const pose = this.getKartPose(id);
    if (!pose) return 0;
    return quatYaw(pose.rot);
  }
}
