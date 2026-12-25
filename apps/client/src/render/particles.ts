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
  seed: number;
  isFlame: number;
  color: THREE.Color;
}

const MAX_PARTICLES = 220;

/**
 * Feature 7: Volumetric Smoke Particle System
 * Renders lit 3D smoke billows & dust clouds with per-pixel spherical normal reconstruction,
 * animated 3D FBM wispy turbulence, Beer-Lambert optical falloff, and Henyey-Greenstein
 * directional sunlight scattering.
 */
export class KartParticleSystem {
  private readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.ShaderMaterial;
  private readonly particles: Particle[] = [];
  private readonly paramArray: Float32Array;
  private readonly paramAttr: THREE.InstancedBufferAttribute;
  private cursor = 0;
  private hadActiveLastFrame = false;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpWorldW = new THREE.Vector3();
  private readonly tmpUpVel = new THREE.Vector3();

  constructor(scene: THREE.Scene, sunDir?: THREE.Vector3) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.paramArray = new Float32Array(MAX_PARTICLES * 4);
    this.paramAttr = new THREE.InstancedBufferAttribute(this.paramArray, 4);
    this.paramAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSmokeParam', this.paramAttr);

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: (sunDir ? sunDir.clone() : new THREE.Vector3(0.55, 0.45, 0.65)).normalize() },
        uSunColor: { value: new THREE.Color('#fff2d6') },
        uSkyColor: { value: new THREE.Color('#93c5fd') },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSmokeParam;
        varying vec2 vQuadUv;
        varying vec4 vParam;
        varying vec3 vColor;
        varying vec3 vViewPosW;

        void main() {
          vQuadUv = uv * 2.0 - 1.0;
          vParam = aSmokeParam;
          #ifdef USE_INSTANCING_COLOR
            vColor = instanceColor;
          #else
            vColor = vec3(0.85);
          #endif

          vec4 worldCenter = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float puffSize = length(vec3(instanceMatrix[0].xyz));
          vec4 mvCenter = viewMatrix * worldCenter;
          mvCenter.xy += position.xy * puffSize;
          vViewPosW = normalize(cameraPosition - worldCenter.xyz);
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;

        varying vec2 vQuadUv;
        varying vec4 vParam;
        varying vec3 vColor;
        varying vec3 vViewPosW;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbmSmoke(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          for (int i = 0; i < 3; i++) {
            s += a * noise2(p);
            p = p * 2.07 + vec2(1.7, -2.3);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          float ageNorm = vParam.x;
          float seed = vParam.y;
          float isFlame = vParam.z;

          float r2 = dot(vQuadUv, vQuadUv);
          if (r2 > 1.0) discard;

          // Billowy volumetric turbulence eroding outer edge cleanly
          float swirl = fbmSmoke(vQuadUv * 2.4 + vec2(seed * 7.3, uTime * 0.45 + ageNorm * 1.6));
          float radial = sqrt(max(0.0, 1.0 - r2));
          float density = clamp(radial * 1.15 - (1.0 - swirl) * (0.28 + ageNorm * 0.34), 0.0, 1.0);
          if (density <= 0.01) discard;

          // 3D volumetric sphere normal + camera-billboard world alignment
          vec3 camRight = normalize(cross(vec3(0.0, 1.0, 0.0), vViewPosW));
          vec3 camUp = cross(vViewPosW, camRight);
          vec3 normalLocal = normalize(vec3(vQuadUv.x * 0.85, vQuadUv.y * 0.85, radial + 0.15) + (swirl - 0.5) * 0.55);
          vec3 normalW = normalize(camRight * normalLocal.x + camUp * normalLocal.y + vViewPosW * normalLocal.z);

          // Henyey-Greenstein forward scattering + wrap illumination from Sun
          float cosTheta = dot(-vViewPosW, uSunDir);
          float g = 0.55;
          float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.15, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
          float wrapSun = clamp(dot(normalW, uSunDir) * 0.55 + 0.45, 0.0, 1.0);

          // Beer-Lambert self-shadowing across volumetric thickness
          float opticalDepth = 1.0 - exp(-density * 2.4);
          float skyBounce = clamp(normalW.y * 0.5 + 0.5, 0.0, 1.0);

          vec3 litSmoke = vColor * (
            uSunColor * (wrapSun * 0.92 + hg * 1.65) +
            uSkyColor * (0.34 + 0.25 * skyBounce)
          );

          // Hot glowing core when emitting Nitro flames
          if (isFlame > 0.5) {
            float core = smoothstep(0.25, 0.92, density) * (1.0 - ageNorm);
            litSmoke = mix(litSmoke, vColor * 2.4 + vec3(0.85, 0.45, 0.15), core);
          }

          float fadeIn = smoothstep(0.0, 0.12, ageNorm);
          float fadeOut = 1.0 - smoothstep(0.32, 1.0, ageNorm);
          float alpha = opticalDepth * fadeIn * fadeOut * (isFlame > 0.5 ? 0.82 : 0.56);

          gl_FragColor = vec4(litSmoke, alpha);
        }
      `,
    });

    this.mesh = new THREE.InstancedMesh(geo, this.mat, MAX_PARTICLES);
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
        size0: 0.35,
        size1: 1.6,
        seed: (i * 0.6180339) % 10,
        isFlame: 0,
        color: zeroColor.clone(),
      });
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, zeroColor);
    }
    scene.add(this.mesh);
  }

  public setSunDirection(dir: THREE.Vector3): void {
    (this.mat.uniforms['uSunDir']!.value as THREE.Vector3).copy(dir).normalize();
  }

  private emit(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: string,
    maxAge: number,
    size0: number,
    size1: number,
    isFlame = 0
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
    p.seed = Math.random() * 10;
    p.isFlame = isFlame;
    p.color.set(colorHex);
  }

  public update(
    dt: number,
    kartPos: THREE.Vector3,
    kartQuat: THREE.Quaternion,
    tel: KartTelemetry,
    wheelLocalOffsets: readonly THREE.Vector3[]
  ): void {
    this.mat.uniforms['uTime']!.value += dt;
    let emitted = false;

    if (tel.speedKmh > 8) {
      for (let i = 0; i < 4; i++) {
        const w = tel.wheels[i]!;
        if (!w.contact || w.normalLoadN < 20) continue;

        const slipHeavy = Math.abs(w.slipAngleDeg) > 6.5 || Math.abs(w.slipRatio) > 0.20;
        const offTrack = w.surface === 'gravel' || w.surface === 'grass';
        if (!slipHeavy && !offTrack) continue;

        if (Math.random() > (offTrack ? 0.72 : 0.55)) continue;

        this.tmpWorldW.copy(wheelLocalOffsets[i]!).applyQuaternion(kartQuat).add(kartPos);
        this.tmpWorldW.y = Math.max(0.08, this.tmpWorldW.y - 0.03);

        this.tmpUpVel.set(
          (Math.random() - 0.5) * 1.1,
          0.45 + Math.random() * 0.75,
          (Math.random() - 0.5) * 1.1
        );

        if (w.surface === 'gravel') {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#c7b89e', 0.65, 0.35, 1.35, 0);
        } else if (w.surface === 'grass') {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#749c56', 0.55, 0.3, 1.15, 0);
        } else {
          this.emit(this.tmpWorldW, this.tmpUpVel, '#e2e8f0', 0.78, 0.38, 1.65, 0);
        }
        emitted = true;
      }
    }

    // Subtle sunlit exhaust wisp at high RPM (kept compact so Chase cam view stays crystal clear)
    if (tel.rpm > 6200 && Math.random() > 0.85) {
      this.tmpWorldW.set(0.16, 0.14, 0.78).applyQuaternion(kartQuat).add(kartPos);
      this.tmpUpVel
        .set((Math.random() - 0.5) * 0.25, 0.22 + Math.random() * 0.2, 0.6 + Math.random() * 0.4)
        .applyQuaternion(kartQuat);
      this.emit(this.tmpWorldW, this.tmpUpVel, '#cbd5e1', 0.36, 0.10, 0.34, 0);
      emitted = true;
    }

    if (tel.nitroActive) {
      this.tmpWorldW.set(0, 0.22, 0.76).applyQuaternion(kartQuat).add(kartPos);
      this.tmpUpVel
        .set((Math.random() - 0.5) * 0.65, 0.16 + Math.random() * 0.35, 2.2 + Math.random() * 1.5)
        .applyQuaternion(kartQuat);
      this.emit(
        this.tmpWorldW,
        this.tmpUpVel,
        Math.random() > 0.35 ? '#38bdf8' : '#f97316',
        0.28,
        0.34,
        0.95,
        1
      );
      emitted = true;
    }

    if (!emitted && !this.hadActiveLastFrame) {
      return;
    }

    let anyActive = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      const p4 = i * 4;
      if (!p.active) {
        this.paramArray[p4] = 1;
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        this.paramArray[p4] = 1;
        continue;
      }

      anyActive = true;
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - 1.9 * dt));

      const scale = THREE.MathUtils.lerp(p.size0, p.size1, Math.pow(t, 0.65));
      this.dummy.position.copy(p.pos);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, p.color);

      this.paramArray[p4] = t;
      this.paramArray[p4 + 1] = p.seed;
      this.paramArray[p4 + 2] = p.isFlame;
      this.paramArray[p4 + 3] = 1;
    }

    this.hadActiveLastFrame = anyActive || emitted;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.paramAttr.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}
