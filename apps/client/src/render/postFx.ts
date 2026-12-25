import * as THREE from 'three';

export interface HeatEmitterSample {
  worldPos: THREE.Vector3;
  intensity: number; // 0..1.5 (exhaust heat or active nitro flame)
}

/**
 * Features 8, 9, 10: Unified Single-Composite Cinematic Post-Processing Pipeline
 * - Feature 8: Heat Haze Distortion (bends background behind exhaust/nitro flames + tarmac horizon)
 * - Feature 9: God Rays (crepuscular radial sunbeams occluded by trees, gantries, and grandstands)
 * - Feature 10: Per-Object Motion Blur (world-space depth reprojection smears scenery & passing objects while keeping the player kart razor-sharp via hero mask)
 */
export class CinematicPostPipeline {
  private sceneRT: THREE.WebGLRenderTarget;
  private heroMaskRT: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly heroWhiteMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });

  private readonly prevViewProj = new THREE.Matrix4();
  private readonly currViewProj = new THREE.Matrix4();
  private readonly invViewProj = new THREE.Matrix4();
  private hasPrevMatrix = false;

  private readonly tmpSunWorld = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();

  constructor(width: number, height: number, pixelRatio: number) {
    const rw = Math.max(2, Math.floor(width * pixelRatio));
    const rh = Math.max(2, Math.floor(height * pixelRatio));

    const depthTex = new THREE.DepthTexture(rw, rh);
    depthTex.type = THREE.UnsignedIntType;

    this.sceneRT = new THREE.WebGLRenderTarget(rw, rh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthTexture: depthTex,
    });

    this.heroMaskRT = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(rw * 0.5)),
      Math.max(2, Math.floor(rh * 0.5)),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
      }
    );

    this.compositeMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        tDepth: { value: depthTex },
        tHeroMask: { value: this.heroMaskRT.texture },
        uTexelSize: { value: new THREE.Vector2(1 / rw, 1 / rh) },
        uTime: { value: 0 },
        uExposure: { value: 1.06 },
        uInvViewProj: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uBlurStrength: { value: 0.72 },
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uGodRayStrength: { value: 0.55 },
        uSunColor: { value: new THREE.Color('#ffdca8') },
        uHeatCenter0: { value: new THREE.Vector3(0.5, 0.5, 0.0) }, // xy=uv, z=strength
        uHeatCenter1: { value: new THREE.Vector3(0.5, 0.5, 0.0) },
        uDryHorizonHeat: { value: 0.35 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tColor;
        uniform sampler2D tDepth;
        uniform sampler2D tHeroMask;
        uniform vec2 uTexelSize;
        uniform float uTime;
        uniform float uExposure;
        uniform mat4 uInvViewProj;
        uniform mat4 uPrevViewProj;
        uniform float uBlurStrength;
        uniform vec2 uSunUv;
        uniform float uGodRayStrength;
        uniform vec3 uSunColor;
        uniform vec3 uHeatCenter0;
        uniform vec3 uHeatCenter1;
        uniform float uDryHorizonHeat;

        varying vec2 vUv;

        vec3 applyHeatDistortionUv(vec2 uv, vec3 heatSpec, float t) {
          if (heatSpec.z <= 0.005) return vec3(0.0);
          vec2 delta = uv - heatSpec.xy;
          delta.x *= 1.35;
          float dist = length(delta);
          float cone = smoothstep(0.22, 0.01, dist) * smoothstep(-0.04, 0.14, delta.y + 0.05);
          if (cone <= 0.001) return vec3(0.0);
          float waveX = sin(uv.y * 120.0 - t * 24.0 + sin(uv.x * 42.0 + t * 9.0));
          float waveY = cos(uv.x * 95.0 + t * 17.0);
          vec2 offset = vec2(waveX, waveY * 0.65) * (0.0065 * heatSpec.z * cone);
          return vec3(offset, cone * heatSpec.z);
        }

        vec3 acesToneMap(vec3 x) {
          const float a = 2.51;
          const float b = 0.03;
          const float c = 2.43;
          const float d = 0.59;
          const float e = 0.14;
          return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        vec3 linearToSrgb(vec3 c) {
          vec3 lo = c * 12.92;
          vec3 hi = pow(max(c, vec3(0.0001)), vec3(1.0 / 2.4)) * 1.055 - 0.055;
          return mix(lo, hi, step(vec3(0.0031308), c));
        }

        void main() {
          // 1. Heat Haze UV Distortion behind exhaust/nitro flames & hot tarmac horizon
          vec3 h0 = applyHeatDistortionUv(vUv, uHeatCenter0, uTime);
          vec3 h1 = applyHeatDistortionUv(vUv, uHeatCenter1, uTime + 1.7);
          vec2 hazeOffset = h0.xy + h1.xy;

          float dCenter = texture2D(tDepth, vUv).r;
          if (uDryHorizonHeat > 0.01 && dCenter > 0.94 && dCenter < 0.9985 && vUv.y > 0.32 && vUv.y < 0.62) {
            float horizonBand = smoothstep(0.32, 0.48, vUv.y) * smoothstep(0.62, 0.48, vUv.y);
            float shimmer = sin(vUv.x * 160.0 + uTime * 11.0) * cos(vUv.y * 210.0 - uTime * 14.0);
            hazeOffset.x += shimmer * 0.0014 * uDryHorizonHeat * horizonBand;
          }

          vec2 baseUv = clamp(vUv + hazeOffset, vec2(0.001), vec2(0.999));

          // 2. Hero Kart Mask (keep car razor-sharp, blur moving scenery & fast objects!)
          vec2 maskStep = uTexelSize * 2.5;
          float heroMask = max(
            max(texture2D(tHeroMask, baseUv).r, texture2D(tHeroMask, baseUv + vec2(maskStep.x, 0.0)).r),
            max(texture2D(tHeroMask, baseUv - vec2(maskStep.x, 0.0)).r, texture2D(tHeroMask, baseUv + vec2(0.0, maskStep.y)).r)
          );

          // 3. Per-Object / World-Reprojected Motion Blur
          vec3 colorSum = texture2D(tColor, baseUv).rgb;
          float blurWeight = (1.0 - smoothstep(0.15, 0.65, heroMask)) * uBlurStrength;
          if (blurWeight > 0.02 && dCenter < 0.9999) {
            vec4 clipPos = vec4(baseUv * 2.0 - 1.0, dCenter * 2.0 - 1.0, 1.0);
            vec4 worldPos = uInvViewProj * clipPos;
            worldPos /= max(0.0001, worldPos.w);
            vec4 prevClip = uPrevViewProj * worldPos;
            vec2 prevUv = (prevClip.xy / max(0.0001, prevClip.w)) * 0.5 + 0.5;
            vec2 vel = (baseUv - prevUv) * blurWeight;
            float velLen = length(vel);
            if (velLen > 0.028) {
              vel *= (0.028 / velLen);
            }
            if (velLen > 0.0008) {
              float totalW = 1.0;
              for (int i = 1; i <= 5; i++) {
                float fi = float(i) / 5.0;
                vec2 sUv = clamp(baseUv - vel * fi, vec2(0.001), vec2(0.999));
                float sMask = texture2D(tHeroMask, sUv).r;
                float w = (1.0 - sMask * 0.85) * (1.0 - fi * 0.45);
                colorSum += texture2D(tColor, sUv).rgb * w;
                totalW += w;
              }
              colorSum /= totalW;
            }
          }

          // Subtle orange/cyan thermal air shimmer highlight inside active nitro wake
          float wakeHighlight = clamp(h0.z + h1.z, 0.0, 1.0);
          colorSum += vec3(0.14, 0.08, 0.02) * wakeHighlight * 0.35;

          // 4. Screen-Space Crepuscular God Rays (occluded by trees, gantries & grandstands)
          if (uGodRayStrength > 0.01) {
            vec2 deltaRay = (baseUv - uSunUv) * (0.92 / 12.0);
            float jitter = fract(sin(dot(baseUv * 512.0, vec2(12.9898, 78.233))) * 43758.5453);
            vec2 rayUv = baseUv - deltaRay * jitter;
            float illumDecay = 1.0;
            vec3 rays = vec3(0.0);
            for (int i = 0; i < 12; i++) {
              rayUv -= deltaRay;
              if (rayUv.x >= 0.0 && rayUv.x <= 1.0 && rayUv.y >= 0.0 && rayUv.y <= 1.0) {
                float rDepth = texture2D(tDepth, rayUv).r;
                // Only unoccluded sky/sun pixels emit light shafts
                float skyOpen = smoothstep(0.992, 0.9995, rDepth);
                vec3 skyCol = texture2D(tColor, rayUv).rgb;
                float lum = dot(skyCol, vec3(0.299, 0.587, 0.114));
                rays += skyCol * skyOpen * smoothstep(0.42, 1.5, lum) * illumDecay;
              }
              illumDecay *= 0.86;
            }
            colorSum += rays * uSunColor * (uGodRayStrength * 0.068);
          }

          // Tone mapping & linear-to-sRGB output
          vec3 finalCol = acesToneMap(colorSum * uExposure);
          gl_FragColor = vec4(linearToSrgb(finalCol), 1.0);
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const rw = Math.max(2, Math.floor(width * pixelRatio));
    const rh = Math.max(2, Math.floor(height * pixelRatio));
    this.sceneRT.setSize(rw, rh);
    this.heroMaskRT.setSize(Math.max(2, Math.floor(rw * 0.5)), Math.max(2, Math.floor(rh * 0.5)));
    (this.compositeMat.uniforms['uTexelSize']!.value as THREE.Vector2).set(1 / rw, 1 / rh);
  }

  public render(opts: {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    heroRoot: THREE.Object3D | null;
    sunDir: THREE.Vector3;
    speedKmh: number;
    timeSec: number;
    dryWeather: boolean;
    indoor: boolean;
    heatEmitters: HeatEmitterSample[];
  }): void {
    const { renderer, scene, camera, heroRoot, sunDir, speedKmh, timeSec, dryWeather, indoor, heatEmitters } = opts;

    camera.updateMatrixWorld();
    this.currViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.invViewProj.copy(this.currViewProj).invert();
    if (!this.hasPrevMatrix) {
      this.prevViewProj.copy(this.currViewProj);
      this.hasPrevMatrix = true;
    }

    // 1. Render main 3D scene into linear HDR sceneRT (with DepthTexture)
    const prevTarget = renderer.getRenderTarget();
    const prevTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;

    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(scene, camera);

    // 2. Render Hero Car Sharpness Mask into half-res heroMaskRT
    renderer.setRenderTarget(this.heroMaskRT);
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const hiddenOthers: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    if (heroRoot) {
      for (const child of scene.children) {
        if (child !== heroRoot && child.visible) {
          hiddenOthers.push({ obj: child, vis: child.visible });
          child.visible = false;
        }
      }
    }
    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = this.heroWhiteMat;
    const prevClearAlpha = renderer.getClearAlpha();
    const prevClearCol = renderer.getClearColor(new THREE.Color());
    renderer.setClearColor('#000000', 1);
    renderer.clear();
    if (heroRoot) {
      renderer.render(scene, camera);
    }
    scene.overrideMaterial = null;
    scene.background = prevBg;
    scene.fog = prevFog;
    for (const h of hiddenOthers) h.obj.visible = h.vis;
    renderer.setClearColor(prevClearCol, prevClearAlpha);

    // 3. Project Sun Screen Position for God Rays
    this.tmpSunWorld.copy(sunDir).multiplyScalar(420).add(camera.position);
    this.tmpProj.copy(this.tmpSunWorld).project(camera);
    camera.getWorldDirection(this.tmpCamDir);
    const sunAlign = this.tmpCamDir.dot(sunDir);
    const godRayStr = indoor
      ? 0.08
      : THREE.MathUtils.clamp((sunAlign + 0.35) * 0.72, 0.0, 0.78);

    (this.compositeMat.uniforms['uSunUv']!.value as THREE.Vector2).set(
      this.tmpProj.x * 0.5 + 0.5,
      this.tmpProj.y * 0.5 + 0.5
    );
    this.compositeMat.uniforms['uGodRayStrength']!.value = godRayStr;

    // 4. Project Heat Haze emitters (exhaust / nitro flames)
    const setHeatUniform = (idx: 0 | 1, sample?: HeatEmitterSample) => {
      const target =
        idx === 0
          ? (this.compositeMat.uniforms['uHeatCenter0']!.value as THREE.Vector3)
          : (this.compositeMat.uniforms['uHeatCenter1']!.value as THREE.Vector3);
      if (!sample || sample.intensity <= 0.01) {
        target.set(0.5, 0.5, 0);
        return;
      }
      this.tmpProj.copy(sample.worldPos).project(camera);
      if (this.tmpProj.z > 1.0) {
        target.set(0.5, 0.5, 0);
        return;
      }
      target.set(this.tmpProj.x * 0.5 + 0.5, this.tmpProj.y * 0.5 + 0.5, sample.intensity);
    };
    setHeatUniform(0, heatEmitters[0]);
    setHeatUniform(1, heatEmitters[1]);

    // 5. Update Motion Blur uniforms & render composite to screen
    this.compositeMat.uniforms['uTime']!.value = timeSec;
    (this.compositeMat.uniforms['uInvViewProj']!.value as THREE.Matrix4).copy(this.invViewProj);
    (this.compositeMat.uniforms['uPrevViewProj']!.value as THREE.Matrix4).copy(this.prevViewProj);
    this.compositeMat.uniforms['uBlurStrength']!.value = THREE.MathUtils.clamp(
      (speedKmh - 12) / 55,
      0.0,
      0.95
    );
    this.compositeMat.uniforms['uDryHorizonHeat']!.value = !indoor && dryWeather ? 0.55 : 0.0;

    renderer.setRenderTarget(prevTarget);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.render(this.quadScene, this.quadCam);
    renderer.toneMapping = prevTone;

    this.prevViewProj.copy(this.currViewProj);
  }

  public dispose(): void {
    this.sceneRT.dispose();
    this.heroMaskRT.dispose();
    this.compositeMat.dispose();
    this.heroWhiteMat.dispose();
  }
}
