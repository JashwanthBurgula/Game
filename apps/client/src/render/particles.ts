import * as THREE from 'three';
import type { KartTelemetry } from '@apex/shared';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  size0: number;
  size1: number;
  color: THREE.Color;
}

const MAX_PARTICLES = 180;

export class KartParticleSystem {
  private readonly mesh: THREE.InstancedMesh;
  private readonly particles: Particle[] = [];
  private cursor = 0;
  private hadActiveLastFrame = false;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpWorldW = new THREE.Vector3();
  private readonly tmpUpVel = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.IcosahedronGeometry(0.14, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroColor = new THREE.Color('#cbd5e1');
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        size0: 0.3,
        size1: 1.5,
        color: zeroColor.clone(),
      });
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, zeroColor);
    }
    scene.add(this.mesh);
  }

  private emit(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: string,
    maxAge: number,
    size0: number,
    size1: number
  ): void {
    const p = this.particles[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.maxAge = maxAge;
    p.size0 = size0;
    p.size1 = size1;
    p.color.set(colorHex);
  }

  public update(
    dt: number,
    kartPos: THREE.Vector3,
    kartQuat: THREE.Quaternion,
    tel: KartTelemetry,
    wheelLocalOffsets: readonly THREE.Vector3[]
  ): void {
    let emitted = false;
    if (tel.speedKmh > 10) {
      for (let i = 0; i < 4; i++) {
        const w = tel.wheels[i]!;
        if (!w.contact || w.normalLoadN < 20) continue;

        const slipHeavy = Math.abs(w.slipAngleDeg) > 8.5 || Math.abs(w.slipRatio) > 0.25;
        const offTrack = w.surface === 'gravel' || w.surface === 'grass';
        if (!slipHeavy && !offTrack) continue;

        if (Math.random() > (offTrack ? 0.65 : 0.45)) continue;

        this.tmpWorldW.copy(wheelLocalOffsets[i]!).applyQuaternion(kartQuat).add(kartPos);
        this.tmpWorldW.y = Math.max(0.05, this.tmpWorldW.y - 0.05);

        this.tmpUpVel.set(
          (Math.random() - 0.5) * 0.9,
          0.35 + Math.random() * 0.6,
          (Math.random() - 0.5) * 0.9
        );

        if (w.surface === 'gravel') {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#b8a990', 0.48, 0.45, 1.8);
        } else if (w.surface === 'grass') {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#5e8242', 0.42, 0.35, 1.4);
        } else {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#e2e8f0', 0.55, 0.4, 2.2);
        }
        emitted = true;
      }
    }

    if (tel.nitroActive) {
      this.tmpWorldW.set(0, 0.22, 0.72).applyQuaternion(kartQuat).add(kartPos);
      this.tmpUpVel.set(
        (Math.random() - 0.5) * 0.7,
        0.15 + Math.random() * 0.35,
        1.8 + Math.random() * 1.4
      ).applyQuaternion(kartQuat);
      this.emit(
        this.tmpWorldW,
        this.tmpUpVel,
        Math.random() > 0.35 ? '#38bdf8' : '#a855f7',
        0.24,
        0.55,
        1.5
      );
      emitted = true;
    }

    if (!emitted && !this.hadActiveLastFrame) {
      return;
    }

    let anyActive = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      anyActive = true;
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(1 - 2.2 * dt);

      const scale = THREE.MathUtils.lerp(p.size0, p.size1, t) * (1 - t * 0.35);
      this.dummy.position.copy(p.pos);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      if (emitted) {
        this.mesh.setColorAt(i, p.color);
      }
    }

    this.hadActiveLastFrame = anyActive || emitted;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (emitted && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
