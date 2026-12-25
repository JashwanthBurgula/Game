import * as THREE from 'three';

/**
 * Clean Cinematic Post-Processing Pipeline (God Rays + ACES Filmic Tone Mapping)
 * Keeps every kart, helmet, tire, and nameplate 100% sharp with zero UV wobble or motion smear.
 */
export class CinematicPostPipeline {
  private sceneRT: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly compositeMat: THREE.ShaderMaterial;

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

    this.compositeMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        tDepth: { value: depthTex },
        uExposure: { value: 1.06 },
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uGodRayStrength: { value: 0.48 },
        uSunColor: { value: new THREE.Color('#ffdca8') },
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
        uniform float uExposure;
        uniform vec2 uSunUv;
        uniform float uGodRayStrength;
        uniform vec3 uSunColor;

        varying vec2 vUv;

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
          vec3 colorSum = texture2D(tColor, vUv).rgb;

          // Screen-Space Crepuscular God Rays (occluded by trees, gantries & grandstands)
          if (uGodRayStrength > 0.01) {
            vec2 deltaRay = (vUv - uSunUv) * (0.90 / 12.0);
            float jitter = fract(sin(dot(vUv * 512.0, vec2(12.9898, 78.233))) * 43758.5453);
            vec2 rayUv = vUv - deltaRay * jitter;
            float illumDecay = 1.0;
            vec3 rays = vec3(0.0);
            for (int i = 0; i < 12; i++) {
              rayUv -= deltaRay;
              if (rayUv.x >= 0.0 && rayUv.x <= 1.0 && rayUv.y >= 0.0 && rayUv.y <= 1.0) {
                float rDepth = texture2D(tDepth, rayUv).r;
                float skyOpen = smoothstep(0.992, 0.9995, rDepth);
                vec3 skyCol = texture2D(tColor, rayUv).rgb;
                float lum = dot(skyCol, vec3(0.299, 0.587, 0.114));
                rays += skyCol * skyOpen * smoothstep(0.45, 1.5, lum) * illumDecay;
              }
              illumDecay *= 0.86;
            }
            colorSum += rays * uSunColor * (uGodRayStrength * 0.055);
          }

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
  }

  public render(opts: {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    sunDir: THREE.Vector3;
    indoor: boolean;
  }): void {
    const { renderer, scene, camera, sunDir, indoor } = opts;

    const prevTarget = renderer.getRenderTarget();
    const prevTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;

    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(scene, camera);

    this.tmpSunWorld.copy(sunDir).multiplyScalar(420).add(camera.position);
    this.tmpProj.copy(this.tmpSunWorld).project(camera);
    camera.getWorldDirection(this.tmpCamDir);
    const sunAlign = this.tmpCamDir.dot(sunDir);
    const godRayStr = indoor
      ? 0.05
      : THREE.MathUtils.clamp((sunAlign + 0.35) * 0.65, 0.0, 0.68);

    (this.compositeMat.uniforms['uSunUv']!.value as THREE.Vector2).set(
      this.tmpProj.x * 0.5 + 0.5,
      this.tmpProj.y * 0.5 + 0.5
    );
    this.compositeMat.uniforms['uGodRayStrength']!.value = godRayStr;

    renderer.setRenderTarget(prevTarget);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.render(this.quadScene, this.quadCam);
    renderer.toneMapping = prevTone;
  }

  public dispose(): void {
    this.sceneRT.dispose();
    this.compositeMat.dispose();
  }
}
