import * as THREE from 'three';
import type { SurfaceType } from '@apex/shared';
import { createProvingTextures } from './textures.js';

export function provingGroundSurfaceQuery(x: number, _y: number, z: number): SurfaceType {
  // Wet asphalt strip
  if (x >= 14 && x <= 26 && z >= -220 && z <= 40) {
    return 'wet_asphalt';
  }
  // FIA Kerb strip
  if (x >= 7 && x <= 10 && z >= -140 && z <= 20) {
    return 'kerb';
  }
  // Grass strip
  if (x >= -34 && x <= -18 && z >= -220 && z <= 40) {
    return 'grass';
  }
  // Gravel trap
  if (x >= -52 && x <= -36 && z >= -220 && z <= 40) {
    return 'gravel';
  }
  // Skidpad painted circle edge
  const dx = x - 65;
  const dz = z + 65;
  const dist = Math.hypot(dx, dz);
  if (Math.abs(dist - 20) < 0.35) {
    return 'painted_line';
  }
  return 'asphalt';
}

export interface ProvingGroundScene {
  group: THREE.Group;
  sunLight: THREE.DirectionalLight;
  updateSunTarget(x: number, z: number): void;
}

export function buildProvingGround(scene: THREE.Scene): ProvingGroundScene {
  const tex = createProvingTextures();
  const group = new THREE.Group();
  scene.add(group);

  // Sky & Fog
  scene.background = new THREE.Color('#8ec5fc');
  scene.fog = new THREE.Fog('#c8e2fa', 120, 420);

  // Sky dome gradient
  const skyGeo = new THREE.SphereGeometry(480, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#2563eb') },
      horizonColor: { value: new THREE.Color('#dbeafe') },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        float t = pow(max(h, 0.0), 0.55);
        gl_FragColor = vec4(mix(horizonColor, topColor, t), 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(skyGeo, skyMat));

  // Lighting
  const hemi = new THREE.HemisphereLight('#e0f2fe', '#334155', 0.85);
  group.add(hemi);

  const sunLight = new THREE.DirectionalLight('#fffbeb', 2.4);
  sunLight.position.set(45, 70, 35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 200;
  sunLight.shadow.camera.left = -45;
  sunLight.shadow.camera.right = 45;
  sunLight.shadow.camera.top = 45;
  sunLight.shadow.camera.bottom = -45;
  sunLight.shadow.bias = -0.0005;
  group.add(sunLight);
  group.add(sunLight.target);

  // Main Asphalt Proving Pad (800 x 800 m)
  const asphaltGeo = new THREE.PlaneGeometry(800, 800);
  asphaltGeo.rotateX(-Math.PI * 0.5);
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: tex.asphaltMap,
    bumpMap: tex.asphaltBump,
    bumpScale: 0.015,
    roughness: 0.78,
    metalness: 0.06,
  });
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  // Helper to place surface test strips
  const addStrip = (
    x1: number,
    x2: number,
    z1: number,
    z2: number,
    y: number,
    mat: THREE.Material
  ) => {
    const w = x2 - x1;
    const d = z2 - z1;
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI * 0.5);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((x1 + x2) * 0.5, y, (z1 + z2) * 0.5);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Wet Asphalt Strip
  addStrip(
    14,
    26,
    -220,
    40,
    0.004,
    new THREE.MeshStandardMaterial({
      map: tex.wetMap,
      roughness: 0.14,
      metalness: 0.35,
    })
  );

  // FIA Red/White Kerb Strip
  addStrip(
    7,
    10,
    -140,
    20,
    0.008,
    new THREE.MeshStandardMaterial({
      map: tex.kerbMap,
      roughness: 0.65,
    })
  );

  // Grass Strip
  addStrip(
    -34,
    -18,
    -220,
    40,
    0.005,
    new THREE.MeshStandardMaterial({
      map: tex.grassMap,
      roughness: 0.92,
    })
  );

  // Gravel Trap
  addStrip(
    -52,
    -36,
    -220,
    40,
    0.006,
    new THREE.MeshStandardMaterial({
      map: tex.gravelMap,
      roughness: 0.96,
    })
  );

  // Painted Grid / Start Box & Lane Lines for clear speed cues
  const lineMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 });
  const amberMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.5 });

  // Centerline dashes along Z
  const dashGeo = new THREE.PlaneGeometry(0.18, 3.0);
  dashGeo.rotateX(-Math.PI * 0.5);
  const dashInst = new THREE.InstancedMesh(dashGeo, lineMat, 45);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 45; i++) {
    dummy.position.set(0, 0.006, 20 - i * 8);
    dummy.updateMatrix();
    dashInst.setMatrixAt(i, dummy.matrix);
  }
  dashInst.receiveShadow = true;
  group.add(dashInst);

  // Braking distance tick bars & marker pylons every 25 m down the straight
  const pylonGeo = new THREE.CylinderGeometry(0.14, 0.2, 0.85, 12);
  const pylonMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.4 });
  for (let z = 0; z >= -200; z -= 25) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(12, 0.25), amberMat);
    bar.rotation.x = -Math.PI * 0.5;
    bar.position.set(0, 0.007, z);
    bar.receiveShadow = true;
    group.add(bar);

    for (const px of [-6.2, 6.2]) {
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.set(px, 0.425, z);
      pylon.castShadow = true;
      group.add(pylon);
    }
  }

  // Skidpad Ring centered at (65, 0, -65), radius 20 m
  const ringGeo = new THREE.RingGeometry(19.65, 20.35, 64);
  ringGeo.rotateX(-Math.PI * 0.5);
  const ring = new THREE.Mesh(ringGeo, lineMat);
  ring.position.set(65, 0.006, -65);
  ring.receiveShadow = true;
  group.add(ring);

  const innerRingGeo = new THREE.RingGeometry(14.8, 15.1, 64);
  innerRingGeo.rotateX(-Math.PI * 0.5);
  const innerRing = new THREE.Mesh(innerRingGeo, amberMat);
  innerRing.position.set(65, 0.006, -65);
  group.add(innerRing);

  // Skidpad center pylon
  const centerCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.6, 1.4, 16),
    new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.4 })
  );
  centerCone.position.set(65, 0.7, -65);
  centerCone.castShadow = true;
  group.add(centerCone);

  // Instanced tire-barrier markers around the proving pad edge for horizon & motion parallax
  const tireWallGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.65, 14);
  const redMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 });
  const redCount = 64;
  const whiteCount = 64;
  const redTires = new THREE.InstancedMesh(tireWallGeo, redMat, redCount);
  const whiteTires = new THREE.InstancedMesh(tireWallGeo, whiteMat, whiteCount);
  let rIdx = 0;
  let wIdx = 0;
  for (let i = 0; i < 128; i++) {
    const angle = (i / 128) * Math.PI * 2;
    const rx = Math.cos(angle) * 240;
    const rz = Math.sin(angle) * 240;
    dummy.position.set(rx, 0.325, rz);
    dummy.updateMatrix();
    if (i % 2 === 0 && rIdx < redCount) {
      redTires.setMatrixAt(rIdx++, dummy.matrix);
    } else if (wIdx < whiteCount) {
      whiteTires.setMatrixAt(wIdx++, dummy.matrix);
    }
  }
  redTires.castShadow = true;
  whiteTires.castShadow = true;
  group.add(redTires);
  group.add(whiteTires);

  return {
    group,
    sunLight,
    updateSunTarget(x: number, z: number) {
      sunLight.position.set(x + 40, 65, z + 30);
      sunLight.target.position.set(x, 0, z);
      sunLight.target.updateMatrixWorld();
    },
  };
}
