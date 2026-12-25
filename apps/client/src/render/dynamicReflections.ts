import * as THREE from 'three';

/**
 * Feature 3: Real-time Dynamic CubeMap Reflections around the player kart.
 * Periodically captures the live 360-degree environment (sky, sun, gantries, grandstands,
 * barriers, scanned trees, and rival karts) onto the kart's clearcoat & chrome materials.
 */
export class DynamicReflectionProbe {
  public readonly renderTarget: THREE.WebGLCubeRenderTarget;
  private readonly cubeCamera: THREE.CubeCamera;
  private frameCounter = 0;
  private hasInitialCapture = false;

  constructor(size = 128) {
    this.renderTarget = new THREE.WebGLCubeRenderTarget(size, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
    });
    this.cubeCamera = new THREE.CubeCamera(0.42, 250, this.renderTarget);
  }

  public get texture(): THREE.CubeTexture {
    return this.renderTarget.texture;
  }

  public captureIfDue(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    kartPos: THREE.Vector3,
    hiddenObjects: THREE.Object3D[],
    intervalFrames = 3
  ): void {
    this.frameCounter++;
    if (this.hasInitialCapture && this.frameCounter % intervalFrames !== 0) {
      return;
    }
    this.hasInitialCapture = true;

    const prevStates = hiddenObjects.map((o) => o.visible);
    const prevEnv = scene.environment;
    for (const o of hiddenObjects) o.visible = false;

    try {
      this.cubeCamera.position.set(kartPos.x, kartPos.y + 0.36, kartPos.z);
      this.cubeCamera.update(renderer, scene);
    } finally {
      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i]!.visible = prevStates[i]!;
      }
      scene.environment = prevEnv;
    }
  }

  public dispose(): void {
    this.renderTarget.dispose();
  }
}
