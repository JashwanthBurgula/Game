import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { add3, scale3, type CompiledTrack, type WeatherCondition } from '@apex/shared';
import { getGlowSpriteTexture } from './kartMesh.js';
import {
  createScannedBoulderGeometry,
  createScannedTreeGeometries,
  getScannedAssetPack,
} from './scannedAssets.js';
import {
  applyLeafTranslucencyShader,
  applyRoadParallaxOcclusionShader,
  setupCsmMaterialSafe,
} from './shaders.js';
import { createProvingTextures } from './textures.js';

export interface TrackSceneOptions {
  weather?: WeatherCondition;
  camera?: THREE.PerspectiveCamera;
  csmEnabled?: boolean;
}

export interface TrackSceneHandle {
  group: THREE.Group;
  racingLineMesh: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  csm: CSM | null;
  sunDir: THREE.Vector3;
  updateSunTarget(x: number, z: number): void;
  setRacingLineVisible(visible: boolean): void;
  setStartLights(redCount: number, greenGo: boolean): void;
  dispose(): void;
}

function makeCheckeredTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const sz = 16;
  for (let y = 0; y < 64; y += sz) {
    for (let x = 0; x < 256; x += sz) {
      ctx.fillStyle = (x / sz + y / sz) % 2 === 0 ? '#f8fafc' : '#0f172a';
      ctx.fillRect(x, y, sz, sz);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSponsorWallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const panels = [
    { bg: '#0f172a', fg: '#38bdf8', text: 'APEX KART GP' },
    { bg: '#1e3a8a', fg: '#f8fafc', text: 'AERO-APEX RACING' },
    { bg: '#14532d', fg: '#bef264', text: 'VOLT GRIP SYSTEMS' },
    { bg: '#7f1d1d', fg: '#fde047', text: 'SUPERKART SERIES' },
  ];
  const pw = 256;
  panels.forEach((p, idx) => {
    const x = idx * pw;
    ctx.fillStyle = p.bg;
    ctx.fillRect(x, 0, pw, 128);
    ctx.fillStyle = p.fg;
    ctx.fillRect(x, 0, pw, 8);
    ctx.fillRect(x, 120, pw, 8);
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.text, x + pw * 0.5, 64);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSpectatorCrowdTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 128);
  const colors = ['#ef4444', '#38bdf8', '#facc15', '#f8fafc', '#fb923c', '#a855f7'];
  let seed = 77;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 56; col++) {
      ctx.fillStyle = colors[Math.floor(rand() * colors.length)]!;
      ctx.fillRect(col * 9 + 2, row * 21 + 6, 6, 12);
      ctx.fillStyle = '#fed7aa';
      ctx.fillRect(col * 9 + 3, row * 21 + 2, 4, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFenceTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
  ctx.lineWidth = 2;
  for (let i = -64; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.moveTo(i + 64, 0);
    ctx.lineTo(i, 64);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeBrakeBoardTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBannerTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 118, 512, 10);
  ctx.fillStyle = fg;
  ctx.font = 'bold 48px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRibbonGeometry(
  track: CompiledTrack,
  getLeftRight: (i: number) => [number, number, number],
  uScale: number,
  vRepeatTotal: number
): THREE.BufferGeometry {
  const n = track.samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = track.samples[idx]!;
    const [leftOff, rightOff, yOff] = getLeftRight(idx);
    const pL = add3(add3(s.pos, scale3(s.right, leftOff)), scale3(s.up, yOff));
    const pR = add3(add3(s.pos, scale3(s.right, rightOff)), scale3(s.up, yOff));

    const vIdx = i * 2;
    positions[vIdx * 3] = pL.x;
    positions[vIdx * 3 + 1] = pL.y;
    positions[vIdx * 3 + 2] = pL.z;

    positions[(vIdx + 1) * 3] = pR.x;
    positions[(vIdx + 1) * 3 + 1] = pR.y;
    positions[(vIdx + 1) * 3 + 2] = pR.z;

    normals[vIdx * 3] = s.up.x;
    normals[vIdx * 3 + 1] = s.up.y;
    normals[vIdx * 3 + 2] = s.up.z;

    normals[(vIdx + 1) * 3] = s.up.x;
    normals[(vIdx + 1) * 3 + 1] = s.up.y;
    normals[(vIdx + 1) * 3 + 2] = s.up.z;

    const vCoord = (i / n) * vRepeatTotal;
    uvs[vIdx * 2] = 0;
    uvs[vIdx * 2 + 1] = vCoord;
    uvs[(vIdx + 1) * 2] = uScale;
    uvs[(vIdx + 1) * 2 + 1] = vCoord;

    if (i < n) {
      const a = vIdx;
      const b = vIdx + 1;
      const d = vIdx + 2;
      const e = vIdx + 3;
      indices.push(a, b, d, b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildVerticalWallGeometry(
  track: CompiledTrack,
  offsetFromCenter: (i: number) => number,
  yBottom: number,
  yTop: number,
  faceInwardSide: 1 | -1,
  uRepeatTotal: number
): THREE.BufferGeometry {
  const n = track.samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = track.samples[idx]!;
    const off = offsetFromCenter(idx);
    const pBot = add3(add3(s.pos, scale3(s.right, off)), scale3(s.up, yBottom));
    const pTop = add3(add3(s.pos, scale3(s.right, off)), scale3(s.up, yTop));

    const vIdx = i * 2;
    positions[vIdx * 3] = pBot.x;
    positions[vIdx * 3 + 1] = pBot.y;
    positions[vIdx * 3 + 2] = pBot.z;
    positions[(vIdx + 1) * 3] = pTop.x;
    positions[(vIdx + 1) * 3 + 1] = pTop.y;
    positions[(vIdx + 1) * 3 + 2] = pTop.z;

    const nx = s.right.x * faceInwardSide;
    const ny = s.right.y * faceInwardSide;
    const nz = s.right.z * faceInwardSide;
    normals[vIdx * 3] = nx;
    normals[vIdx * 3 + 1] = ny;
    normals[vIdx * 3 + 2] = nz;
    normals[(vIdx + 1) * 3] = nx;
    normals[(vIdx + 1) * 3 + 1] = ny;
    normals[(vIdx + 1) * 3 + 2] = nz;

    const u = faceInwardSide === -1 ? (1 - i / n) * uRepeatTotal : (i / n) * uRepeatTotal;
    uvs[vIdx * 2] = u;
    uvs[vIdx * 2 + 1] = 0;
    uvs[(vIdx + 1) * 2] = u;
    uvs[(vIdx + 1) * 2 + 1] = 1;

    if (i < n) {
      const a = vIdx;
      const b = vIdx + 1;
      const d = vIdx + 2;
      const e = vIdx + 3;
      if (faceInwardSide === -1) {
        indices.push(a, b, d, b, e, d);
      } else {
        indices.push(a, d, b, b, d, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function buildTrackScene(
  scene: THREE.Scene,
  track: CompiledTrack,
  options?: TrackSceneOptions
): TrackSceneHandle {
  const weather: WeatherCondition = options?.weather ?? 'dry';
  const theme = track.def.theme;
  const isIndoor = theme === 'warehouse';
  const group = new THREE.Group();
  scene.add(group);

  const tex = createProvingTextures();
  const scanned = getScannedAssetPack();
  tex.asphaltMap.repeat.set(1, 1);
  tex.asphaltBump.repeat.set(1, 1);
  tex.grassMap.repeat.set(45, 45);
  tex.kerbMap.repeat.set(1, 1);

  const sunDir = new THREE.Vector3(0.55, theme === 'harbor' ? 0.16 : 0.34, 0.65).normalize();

  // Theme & Weather-Calibrated Sky / Atmospheric Fog
  const bgHex = isIndoor
    ? '#0b101b'
    : weather === 'wet'
      ? '#64748b'
      : theme === 'harbor'
        ? '#1e293b'
        : theme === 'ridgeline'
          ? '#60a5fa'
          : '#7dd3fc';
  const fogHex = isIndoor
    ? '#0f172a'
    : weather === 'wet'
      ? '#94a3b8'
      : theme === 'harbor'
        ? '#f97316'
        : theme === 'ridgeline'
          ? '#bbf7d0'
          : '#fed7aa';

  scene.background = new THREE.Color(bgHex);
  scene.fog = new THREE.Fog(fogHex, isIndoor ? 70 : 125, isIndoor ? 260 : 440);

  if (!isIndoor) {
    const topCol =
      weather === 'wet'
        ? '#334155'
        : theme === 'harbor'
          ? '#0f172a'
          : theme === 'ridgeline'
            ? '#0369a1'
            : '#1d4ed8';
    const horCol =
      weather === 'wet'
        ? '#94a3b8'
        : theme === 'harbor'
          ? '#fb923c'
          : theme === 'ridgeline'
            ? '#a7f3d0'
            : '#fde68a';
    const skyGeo = new THREE.SphereGeometry(500, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(topCol) },
        horizonColor: { value: new THREE.Color(horCol) },
        sunDir: { value: sunDir.clone() },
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
        uniform vec3 sunDir;
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float t = pow(max(dir.y, 0.0), 0.50);
          vec3 col = mix(horizonColor, topColor, t);
          // High-altitude sunlit cirrus ribbons
          vec2 uv = dir.xz / max(0.14, abs(dir.y) + 0.16);
          float cloudBand = sin(uv.x * 1.4 + sin(uv.y * 0.9)) * cos(uv.y * 1.1 + uv.x * 0.5);
          float cloudMask = smoothstep(0.25, 0.85, cloudBand) * smoothstep(0.03, 0.28, dir.y);
          vec3 cloudCol = mix(horizonColor * 1.15, vec3(1.0, 0.96, 0.9), 0.55);
          col = mix(col, cloudCol, cloudMask * 0.34);
          float sunDisk = pow(max(dot(dir, sunDir), 0.0), 120.0);
          float sunGlow = pow(max(dot(dir, sunDir), 0.0), 16.0);
          col += vec3(1.0, 0.92, 0.72) * sunGlow * 0.65 + vec3(1.0, 0.98, 0.9) * sunDisk * 2.5;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    group.add(new THREE.Mesh(skyGeo, skyMat));
  }

  const hemi = new THREE.HemisphereLight(
    isIndoor ? '#bae6fd' : '#fef3c7',
    isIndoor ? '#1e293b' : '#334155',
    isIndoor ? 1.05 : 0.95
  );
  group.add(hemi);

  const sunColorHex = isIndoor ? '#e0f2fe' : theme === 'harbor' ? '#fdba74' : '#fff2d6';
  const sunIntensity = isIndoor ? 1.85 : weather === 'wet' ? 1.9 : 2.7;

  // Feature 6: Cascaded Shadow Maps (3 cascades: near kart + mid kerbs + far grandstands/trees)
  let csm: CSM | null = null;
  if (options?.camera && (options?.csmEnabled ?? true)) {
    csm = new CSM({
      maxFar: 135,
      cascades: 3,
      mode: 'practical',
      parent: group,
      shadowMapSize: 1024,
      lightDirection: sunDir.clone().negate(),
      lightIntensity: sunIntensity,
      lightNear: 1,
      lightFar: 260,
      lightMargin: 80,
      camera: options.camera,
    });
    csm.fade = true;
    for (const cl of csm.lights) {
      cl.color.set(sunColorHex);
      cl.shadow.bias = -0.0004;
      cl.shadow.normalBias = 0.025;
    }
  }

  const sunLight = new THREE.DirectionalLight(sunColorHex, csm ? 0.0 : sunIntensity);
  sunLight.position.set(55, 72, 45);
  sunLight.castShadow = !csm;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 150;
  sunLight.shadow.camera.left = -32;
  sunLight.shadow.camera.right = 32;
  sunLight.shadow.camera.top = 32;
  sunLight.shadow.camera.bottom = -32;
  sunLight.shadow.bias = -0.0005;
  if (!csm) {
    group.add(sunLight);
    group.add(sunLight.target);
  }

  const regCsm = <T extends THREE.Material>(m: T): T => {
    setupCsmMaterialSafe(csm, m);
    return m;
  };

  // 1. Biome Surrounding Floor (Indoor Concrete / Bay Water + Grass / Forest Hills)
  const terrainGeo = new THREE.PlaneGeometry(980, 980);
  terrainGeo.rotateX(-Math.PI * 0.5);
  const terrainMat = regCsm(
    isIndoor
      ? new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.55, metalness: 0.15 })
      : new THREE.MeshStandardMaterial({ map: tex.grassMap, roughness: 0.94, metalness: 0.02 })
  );
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.position.set(60, isIndoor ? -0.08 : theme === 'ridgeline' ? -2.2 : -0.22, 10);
  terrain.receiveShadow = true;
  group.add(terrain);

  if (theme === 'harbor') {
    const waterGeo = new THREE.PlaneGeometry(360, 720);
    waterGeo.rotateX(-Math.PI * 0.5);
    const water = new THREE.Mesh(
      waterGeo,
      new THREE.MeshStandardMaterial({
        color: '#0c4a6e',
        roughness: 0.12,
        metalness: 0.72,
      })
    );
    water.position.set(-196, -0.35, 10);
    group.add(water);
  }

  if (isIndoor) {
    // Indoor Warehouse Ceiling Truss + Glowing Neon Light Bars + Overpass Bridge Supports
    const roofMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.75, metalness: 0.5 });
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), roofMat);
    roof.rotation.x = Math.PI * 0.5;
    roof.position.set(0, 18.5, 10);
    group.add(roof);

    const trussMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.7 });
    const neonCyanMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#38bdf8',
      emissiveIntensity: 2.2,
    });
    const neonPinkMat = new THREE.MeshStandardMaterial({
      color: '#e879f9',
      emissive: '#e879f9',
      emissiveIntensity: 2.0,
    });
    for (let z = -90; z <= 110; z += 28) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(220, 0.7, 0.9), trussMat);
      beam.position.set(0, 16.5, z);
      group.add(beam);
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(44, 0.25, 0.5),
        z % 56 === 0 ? neonCyanMat : neonPinkMat
      );
      lamp.position.set(0, 15.9, z);
      group.add(lamp);
    }

    // Bridge structural support columns beside the underpass road shoulders (cleared outside track)
    for (const bx of [-8.6, 8.6]) {
      for (const bz of [-6.8, 6.8]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 3.85, 0.9), trussMat);
        pillar.position.set(bx, 1.9, bz);
        pillar.castShadow = true;
        group.add(pillar);
      }
    }
  } else {
    // Distant hills silhouette merged into 1 draw call
    const hillMat = new THREE.MeshStandardMaterial({
      color: theme === 'ridgeline' ? '#14532d' : '#1e4620',
      roughness: 0.95,
    });
    const hillGeos: THREE.BufferGeometry[] = [];
    const hDummy = new THREE.Object3D();
    for (let h = 0; h < 14; h++) {
      const ang = (h / 14) * Math.PI * 2;
      const dist = 280 + (h % 3) * 45;
      const hg = new THREE.SphereGeometry(55 + (h % 4) * 14, 12, 8);
      hDummy.scale.set(1.8, theme === 'ridgeline' ? 0.55 : 0.35, 1.4);
      hDummy.position.set(55 + Math.cos(ang) * dist, -4, 15 + Math.sin(ang) * dist);
      hDummy.updateMatrix();
      hg.applyMatrix4(hDummy.matrix);
      hillGeos.push(hg);
    }
    const mergedHills = mergeGeometries(hillGeos, false);
    for (const hg of hillGeos) hg.dispose();
    if (mergedHills) {
      group.add(new THREE.Mesh(mergedHills, hillMat));
    }
  }

  // 2. Painted Asphalt Runoff Aprons (shoulder-only strips -> cuts center-screen PBR overdraw by 3x)
  const greenApronMat = regCsm(new THREE.MeshStandardMaterial({
    color:
      theme === 'warehouse'
        ? '#0284c7'
        : theme === 'harbor'
          ? '#0e7490'
          : theme === 'ridgeline'
            ? '#15803d'
            : '#0f9d58',
    roughness: weather === 'wet' ? 0.35 : 0.72,
    metalness: 0.08,
  }));
  const apronGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const g = buildRibbonGeometry(
      track,
      (i) => {
        const hw = track.samples[i]!.widthM * 0.5;
        return side < 0 ? [-hw - 1.95, -hw + 0.05, -0.008] : [hw - 0.05, hw + 1.95, -0.008];
      },
      1,
      120
    );
    apronGeos.push(g.index ? g.toNonIndexed() : g);
  }
  const mergedApron = mergeGeometries(apronGeos, false);
  for (const g of apronGeos) g.dispose();
  if (mergedApron) {
    const greenApronMesh = new THREE.Mesh(mergedApron, greenApronMat);
    greenApronMesh.receiveShadow = true;
    group.add(greenApronMesh);
  }

  // Outer shoulder runoff ribbons (side-only strips outside painted apron)
  const runoffMat = regCsm(
    isIndoor
      ? new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 })
      : new THREE.MeshStandardMaterial({ map: tex.grassMap, roughness: 0.92 })
  );
  const runoffGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const g = buildRibbonGeometry(
      track,
      (i) => {
        const hw = track.samples[i]!.widthM * 0.5;
        return side < 0 ? [-hw - 4.6, -hw - 1.90, -0.024] : [hw + 1.90, hw + 4.6, -0.024];
      },
      1.5,
      110
    );
    runoffGeos.push(g.index ? g.toNonIndexed() : g);
  }
  const mergedRunoff = mergeGeometries(runoffGeos, false);
  for (const g of runoffGeos) g.dispose();
  if (mergedRunoff) {
    const runoffMesh = new THREE.Mesh(mergedRunoff, runoffMat);
    runoffMesh.receiveShadow = true;
    group.add(runoffMesh);
  }

  // 3. Main Asphalt Road with Photo-Scanned Aggregate + Parallax Occlusion Mapping (POM)
  const roadGeo = buildRibbonGeometry(
    track,
    (i) => {
      const hw = track.samples[i]!.widthM * 0.5;
      return [-hw, hw, 0.0];
    },
    4,
    240
  );
  const roadMat = new THREE.MeshStandardMaterial({
    map: scanned.asphaltAlbedo,
    roughnessMap: scanned.asphaltRoughness,
    color: weather === 'wet' ? '#94a3b8' : '#ffffff',
    roughness: weather === 'wet' ? 0.24 : weather === 'damp' ? 0.46 : 0.78,
    metalness: weather === 'wet' ? 0.26 : 0.08,
  });
  applyRoadParallaxOcclusionShader(roadMat, scanned.asphaltHeight, {
    scale: 0.036,
    wet: weather === 'wet',
  });
  regCsm(roadMat);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Dark rubberized racing groove along ideal line
  const grooveGeo = buildRibbonGeometry(
    track,
    (i) => {
      const s = track.samples[i]!;
      return [s.racingLineOffsetM - 1.35, s.racingLineOffsetM + 1.35, 0.003];
    },
    1,
    100
  );
  const grooveMesh = new THREE.Mesh(
    grooveGeo,
    new THREE.MeshBasicMaterial({
      color: '#090b10',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    })
  );
  group.add(grooveMesh);

  // 4. Crisp White Track Edge Lines (merged into 1 draw call)
  const whiteLineMat = regCsm(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 }));
  const lineGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const lineGeo = buildRibbonGeometry(
      track,
      (i) => {
        const hw = track.samples[i]!.widthM * 0.5;
        return side < 0 ? [-hw, -hw + 0.18, 0.007] : [hw - 0.18, hw, 0.007];
      },
      1,
      60
    );
    lineGeos.push(lineGeo.index ? lineGeo.toNonIndexed() : lineGeo);
  }
  const mergedLines = mergeGeometries(lineGeos, false);
  for (const g of lineGeos) g.dispose();
  if (mergedLines) {
    const linesMesh = new THREE.Mesh(mergedLines, whiteLineMat);
    linesMesh.receiveShadow = true;
    group.add(linesMesh);
  }

  // 5. 3D FIA Kerbs (merged into 1 draw call) + Apex Cones (1 InstancedMesh)
  const kerbMat = regCsm(new THREE.MeshStandardMaterial({ map: tex.kerbMap, roughness: 0.58 }));
  const n = track.samples.length;
  const kerbGeos: THREE.BufferGeometry[] = [];
  const conePositions: THREE.Vector3[] = [];
  for (const kz of track.def.kerbs) {
    const startIdx = Math.floor(kz.startFrac * n);
    const endIdx = Math.floor(kz.endFrac * n);
    const sides: Array<'left' | 'right'> = kz.side === 'both' ? ['left', 'right'] : [kz.side];
    for (const side of sides) {
      const segIndices: number[] = [];
      const positions: number[] = [];
      const uvs: number[] = [];
      const normals: number[] = [];
      let count = 0;
      for (let idx = startIdx; idx <= endIdx; idx++) {
        const s = track.samples[idx % n]!;
        const hw = s.widthM * 0.5;
        const kw = kz.widthM ?? 0.95;
        const offA = side === 'left' ? -hw - kw : hw;
        const offB = side === 'left' ? -hw : hw + kw;
        const pA = add3(add3(s.pos, scale3(s.right, offA)), scale3(s.up, 0.025));
        const pB = add3(add3(s.pos, scale3(s.right, offB)), scale3(s.up, 0.025));
        positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
        normals.push(s.up.x, s.up.y, s.up.z, s.up.x, s.up.y, s.up.z);
        const v = count * 0.35;
        uvs.push(0, v, 1, v);
        if (count > 0) {
          const base = (count - 1) * 2;
          segIndices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
        count++;
      }
      if (segIndices.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        g.setIndex(segIndices);
        kerbGeos.push(g.toNonIndexed());
        g.dispose();
      }

      const midIdx = Math.floor((startIdx + endIdx) * 0.5) % n;
      const ms = track.samples[midIdx]!;
      const kw = kz.widthM ?? 0.95;
      const bollardOff = side === 'left' ? -ms.widthM * 0.5 - kw * 0.75 : ms.widthM * 0.5 + kw * 0.75;
      const bp = add3(ms.pos, scale3(ms.right, bollardOff));
      conePositions.push(new THREE.Vector3(bp.x, bp.y + 0.26, bp.z));
    }
  }
  if (kerbGeos.length > 0) {
    const mergedKerbs = mergeGeometries(kerbGeos, false);
    for (const g of kerbGeos) g.dispose();
    if (mergedKerbs) {
      const m = new THREE.Mesh(mergedKerbs, kerbMat);
      m.receiveShadow = true;
      group.add(m);
    }
  }
  if (conePositions.length > 0) {
    const coneInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.08, 0.16, 0.52, 8),
      new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.4 }),
      conePositions.length
    );
    const cd = new THREE.Object3D();
    conePositions.forEach((p, idx) => {
      cd.position.copy(p);
      cd.updateMatrix();
      coneInst.setMatrixAt(idx, cd.matrix);
    });
    group.add(coneInst);
  }

  // 6. Continuous Sponsor Barrier Walls + Chain-Link Catch Fencing (static, zero shadow casting overhead)
  const wallMat = regCsm(new THREE.MeshStandardMaterial({
    map: makeSponsorWallTexture(),
    roughness: 0.45,
    metalness: 0.1,
    side: THREE.DoubleSide,
  }));
  const fenceMat = new THREE.MeshBasicMaterial({
    map: makeFenceTexture(),
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  for (const side of [-1, 1] as const) {
    const wallGeo = buildVerticalWallGeometry(
      track,
      (i) => side * (track.samples[i]!.widthM * 0.5 + 4.35),
      -0.05,
      0.92,
      side === 1 ? -1 : 1,
      26
    );
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.receiveShadow = true;
    group.add(wallMesh);

    const fenceGeo = buildVerticalWallGeometry(
      track,
      (i) => side * (track.samples[i]!.widthM * 0.5 + 4.45),
      0.92,
      2.35,
      side === 1 ? -1 : 1,
      140
    );
    const fenceMesh = new THREE.Mesh(fenceGeo, fenceMat);
    group.add(fenceMesh);
  }

  // 7. Stacked Torus Tire Barriers at Heavy Corners (175957 / 180017 / 180055)
  const tireWallPos: Array<{ pos: THREE.Vector3; col: 'red' | 'white' | 'black' }> = [];
  for (let i = 0; i < n; i += 3) {
    const s = track.samples[i]!;
    if (Math.abs(s.curvature) < 0.016) continue; // concentrate stacks around corners
    const out = s.widthM * 0.5 + 3.65;
    const side = s.curvature > 0 ? -1 : 1; // outside of the corner!
    const p = add3(s.pos, scale3(s.right, side * out));
    const idxBlock = Math.floor(i / 3) % 3;
    const col = idxBlock === 0 ? 'red' : idxBlock === 1 ? 'white' : 'black';
    tireWallPos.push({ pos: new THREE.Vector3(p.x, p.y + 0.19, p.z), col });
    tireWallPos.push({ pos: new THREE.Vector3(p.x, p.y + 0.54, p.z), col });
  }
  const torusGeo = new THREE.TorusGeometry(0.32, 0.16, 8, 16);
  torusGeo.rotateX(Math.PI * 0.5);
  const makeTireInst = (list: THREE.Vector3[], hex: string) => {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(
      torusGeo,
      new THREE.MeshStandardMaterial({ color: hex, roughness: 0.65 }),
      list.length
    );
    const d = new THREE.Object3D();
    list.forEach((v, idx) => {
      d.position.copy(v);
      d.updateMatrix();
      inst.setMatrixAt(idx, d.matrix);
    });
    inst.receiveShadow = true;
    group.add(inst);
  };
  makeTireInst(
    tireWallPos.filter((t) => t.col === 'red').map((t) => t.pos),
    '#dc2626'
  );
  makeTireInst(
    tireWallPos.filter((t) => t.col === 'white').map((t) => t.pos),
    '#f8fafc'
  );
  makeTireInst(
    tireWallPos.filter((t) => t.col === 'black').map((t) => t.pos),
    '#18181b'
  );

  // 8. Racing Line Coach Ribbon (Toggleable)
  const coachPositions = new Float32Array((n + 1) * 2 * 3);
  const coachColors = new Float32Array((n + 1) * 2 * 3);
  const coachIndices: number[] = [];
  const colGreen = new THREE.Color('#22c55e');
  const colRed = new THREE.Color('#ef4444');
  const colAmber = new THREE.Color('#f59e0b');
  for (let i = 0; i <= n; i++) {
    const s = track.samples[i % n]!;
    const center = add3(s.pos, scale3(s.right, s.racingLineOffsetM));
    const pL = add3(add3(center, scale3(s.right, -0.28)), scale3(s.up, 0.016));
    const pR = add3(add3(center, scale3(s.right, 0.28)), scale3(s.up, 0.016));
    const vIdx = i * 2;
    coachPositions[vIdx * 3] = pL.x;
    coachPositions[vIdx * 3 + 1] = pL.y;
    coachPositions[vIdx * 3 + 2] = pL.z;
    coachPositions[(vIdx + 1) * 3] = pR.x;
    coachPositions[(vIdx + 1) * 3 + 1] = pR.y;
    coachPositions[(vIdx + 1) * 3 + 2] = pR.z;

    const c = s.brakeZone ? colRed : Math.abs(s.curvature) > 0.02 ? colAmber : colGreen;
    coachColors[vIdx * 3] = c.r;
    coachColors[vIdx * 3 + 1] = c.g;
    coachColors[vIdx * 3 + 2] = c.b;
    coachColors[(vIdx + 1) * 3] = c.r;
    coachColors[(vIdx + 1) * 3 + 1] = c.g;
    coachColors[(vIdx + 1) * 3 + 2] = c.b;

    if (i < n) {
      coachIndices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2);
    }
  }
  const coachGeo = new THREE.BufferGeometry();
  coachGeo.setAttribute('position', new THREE.BufferAttribute(coachPositions, 3));
  coachGeo.setAttribute('color', new THREE.BufferAttribute(coachColors, 3));
  coachGeo.setIndex(coachIndices);
  const racingLineMesh = new THREE.Mesh(
    coachGeo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    })
  );
  group.add(racingLineMesh);

  // 9. Start/Finish Checkered Line + Painted Grid Boxes (180011!)
  const sf = track.sampleAtS(0);
  const sfYaw = Math.atan2(-sf.tangent.x, -sf.tangent.z);
  const sfLine = new THREE.Mesh(
    new THREE.PlaneGeometry(sf.widthM, 1.5),
    new THREE.MeshStandardMaterial({ map: makeCheckeredTexture(), roughness: 0.5 })
  );
  sfLine.rotation.x = -Math.PI * 0.5;
  sfLine.rotation.z = sfYaw;
  sfLine.position.set(sf.pos.x, sf.pos.y + 0.012, sf.pos.z);
  sfLine.receiveShadow = true;
  group.add(sfLine);

  for (let slot = 0; slot < 4; slot++) {
    const gp = track.getGridPose(slot);
    const box = new THREE.Group();
    box.position.set(gp.pos.x, gp.pos.y + 0.01, gp.pos.z);
    box.rotation.y = gp.yawRad;
    const frontBar = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.14), whiteLineMat);
    frontBar.rotation.x = -Math.PI * 0.5;
    frontBar.position.set(0, 0, -1.1);
    box.add(frontBar);
    for (const s of [-0.85, 0.85]) {
      const sideBar = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1.1), whiteLineMat);
      sideBar.rotation.x = -Math.PI * 0.5;
      sideBar.position.set(s, 0, -0.55);
      box.add(sideBar);
    }
    group.add(box);
  }

  // 10. Start/Finish Overhead Gantry with 5 Glowing Racing Lights (180011!)
  const gantry = new THREE.Group();
  gantry.position.set(sf.pos.x, sf.pos.y, sf.pos.z);
  gantry.rotation.y = sfYaw;
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.35, metalness: 0.8 });
  const halfSpan = sf.widthM * 0.5 + 1.4;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.48, 5.0, 0.48), pillarMat);
    post.position.set(side * halfSpan, 2.5, 0);
    post.castShadow = true;
    gantry.add(post);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(halfSpan * 2 + 0.6, 1.25, 0.5),
    new THREE.MeshStandardMaterial({
      map: makeBannerTexture(track.def.name.toUpperCase(), '#090d16', '#f8fafc'),
      roughness: 0.35,
    })
  );
  banner.position.set(0, 4.5, 0);
  banner.castShadow = true;
  gantry.add(banner);

  // 5-Light Start Pod
  const lightPod = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.65, 0.25), pillarMat);
  lightPod.position.set(0, 3.55, 0.22);
  gantry.add(lightPod);

  const startLightMats: THREE.MeshStandardMaterial[] = [];
  const startLightGlows: THREE.Sprite[] = [];
  const glowTex = getGlowSpriteTexture();
  for (let l = 0; l < 5; l++) {
    const mat = new THREE.MeshStandardMaterial({
      color: '#2a0f14',
      emissive: '#ff1e1e',
      emissiveIntensity: 0.08,
      roughness: 0.2,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), mat);
    bulb.scale.set(1, 1, 0.45);
    bulb.position.set(-1.12 + l * 0.56, 3.55, 0.35);
    gantry.add(bulb);
    startLightMats.push(mat);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: '#ff2e2e',
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.scale.set(1.15, 1.15, 1);
    halo.position.set(-1.12 + l * 0.56, 3.55, 0.44);
    gantry.add(halo);
    startLightGlows.push(halo);
  }
  group.add(gantry);

  // 11. Spectator Grandstands with Crowd & Floodlight Towers (175957 & 180017!)
  const crowdTex = makeSpectatorCrowdTexture();
  const buildGrandstand = (sFrac: number, side: 1 | -1, length: number) => {
    const gsSample = track.sampleAtS(track.totalLengthM * sFrac);
    const gsGroup = new THREE.Group();
    const gsPos = add3(gsSample.pos, scale3(gsSample.right, side * (gsSample.widthM * 0.5 + 14.5)));
    gsGroup.position.set(gsPos.x, gsPos.y, gsPos.z);
    gsGroup.rotation.y =
      Math.atan2(-gsSample.tangent.x, -gsSample.tangent.z) + (side === 1 ? Math.PI : 0);

    const standBase = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 4.4, length),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 })
    );
    standBase.position.set(-2.5, 2.2, 0);
    standBase.castShadow = true;
    standBase.receiveShadow = true;
    gsGroup.add(standBase);

    const crowdPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(length - 2, 5.2),
      new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.85 })
    );
    crowdPlane.rotation.y = Math.PI * 0.5;
    crowdPlane.rotation.x = -0.35;
    crowdPlane.position.set(-1.2, 4.0, 0);
    gsGroup.add(crowdPlane);

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(9.2, 0.35, length + 2),
      new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.3, metalness: 0.45 })
    );
    roof.position.set(-1.6, 6.8, 0);
    roof.rotation.z = -0.12;
    roof.castShadow = true;
    gsGroup.add(roof);

    // Floodlight mast on top of grandstand
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 4.5, 8), pillarMat);
    mast.position.set(-3.0, 8.8, 0);
    gsGroup.add(mast);
    const lampBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 1.0, 5.5),
      new THREE.MeshStandardMaterial({ color: '#fef9c3', emissive: '#fef08a', emissiveIntensity: 1.5 })
    );
    lampBar.position.set(-2.8, 11.0, 0);
    gsGroup.add(lampBar);

    group.add(gsGroup);
  };

  buildGrandstand(0.03, -1, 44); // Left main straight grandstand
  buildGrandstand(0.16, -1, 34); // Turn 1 spectator grandstand

  // 12. Race Control Tower & Paddock Tents (180017)
  const towerSample = track.sampleAtS(track.totalLengthM * 0.96);
  const towerPos = add3(towerSample.pos, scale3(towerSample.right, towerSample.widthM * 0.5 + 14));
  const tower = new THREE.Group();
  tower.position.set(towerPos.x, towerPos.y, towerPos.z);
  const towerBody = new THREE.Mesh(
    new THREE.BoxGeometry(5.5, 8.5, 6.5),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.6 })
  );
  towerBody.position.y = 4.25;
  towerBody.castShadow = true;
  tower.add(towerBody);
  const glassDeck = new THREE.Mesh(
    new THREE.BoxGeometry(6.2, 2.2, 7.2),
    new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.12, metalness: 0.85 })
  );
  glassDeck.position.y = 7.4;
  tower.add(glassDeck);
  group.add(tower);

  // Paddock Canopy Tents
  const tentColors = ['#dc2626', '#2563eb', '#f8fafc', '#f59e0b'];
  for (let t = 0; t < 4; t++) {
    const ts = track.sampleAtS(track.totalLengthM * (0.87 + t * 0.02));
    const tp = add3(ts.pos, scale3(ts.right, ts.widthM * 0.5 + 13));
    const tent = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 2.2, 4),
      new THREE.MeshStandardMaterial({ color: tentColors[t]!, roughness: 0.6 })
    );
    tent.rotation.y = Math.PI * 0.25;
    tent.position.set(tp.x, tp.y + 2.6, tp.z);
    tent.castShadow = true;
    group.add(tent);
  }

  // 13. Braking Marker Boards (100, 50, 25) before Turn 1 & Hairpin
  const addBrakeBoards = (cornerStartFrac: number) => {
    const sCorner = cornerStartFrac * track.totalLengthM;
    for (const [distM, label] of [
      [55, '100'],
      [32, '50'],
      [15, '25'],
    ] as const) {
      const s = track.sampleAtS(sCorner - distM);
      const bp = add3(s.pos, scale3(s.right, -s.widthM * 0.5 - 2.35));
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.85, 0.85),
        new THREE.MeshStandardMaterial({ map: makeBrakeBoardTexture(label), roughness: 0.4 })
      );
      board.position.set(bp.x, bp.y + 0.7, bp.z);
      board.rotation.y = Math.atan2(-s.tangent.x, -s.tangent.z) + Math.PI * 0.35;
      board.castShadow = true;
      group.add(board);
    }
  };
  addBrakeBoards(0.14);
  addBrakeBoards(0.70);

  // 14. Feature 1 & 5: Photo-Scanned Trees (with Leaf Translucency) & Photo-Scanned Boulders
  if (!isIndoor) {
    const treeCount = theme === 'ridgeline' ? 140 : 96;
    const { trunkGeo, canopyGeo } = createScannedTreeGeometries();
    const trunkMat = regCsm(
      new THREE.MeshStandardMaterial({
        map: scanned.barkAlbedo,
        normalMap: scanned.barkNormal,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughness: 0.92,
      })
    );
    const canopyMat = new THREE.MeshStandardMaterial({
      map: scanned.leafAlbedo,
      color: theme === 'ridgeline' ? '#bbf7d0' : '#ffffff',
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.04,
    });
    applyLeafTranslucencyShader(canopyMat, sunDir, sunColorHex);
    regCsm(canopyMat);

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const crowns = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
    trunks.castShadow = true;
    trunks.receiveShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = true;

    let tPlaced = 0;
    let seed = 4242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const dummy = new THREE.Object3D();
    const minForestX = theme === 'harbor' ? -4 : -90;
    for (let attempt = 0; attempt < 1400 && tPlaced < treeCount; attempt++) {
      const tx = minForestX + rand() * 310;
      const tz = -210 + rand() * 430;
      const proj = track.projectPoint(tx, tz);
      if (Math.abs(proj.lateralOffsetM) > proj.widthM * 0.5 + 15) {
        const sc = 0.88 + rand() * 0.82;
        const groundY = theme === 'ridgeline' ? Math.max(-1.8, proj.sample.pos.y - 0.6) : -0.15;
        dummy.position.set(tx, groundY, tz);
        dummy.rotation.set((rand() - 0.5) * 0.06, rand() * Math.PI * 2, (rand() - 0.5) * 0.06);
        dummy.scale.set(sc, sc * (0.9 + rand() * 0.28), sc);
        dummy.updateMatrix();
        trunks.setMatrixAt(tPlaced, dummy.matrix);
        crowns.setMatrixAt(tPlaced, dummy.matrix);
        tPlaced++;
      }
    }
    trunks.count = tPlaced;
    crowns.count = tPlaced;
    group.add(trunks);
    group.add(crowns);

    // Photo-Scanned Mossy Cliff Boulders & Trackside Rocks
    const rockCount = theme === 'ridgeline' ? 84 : 48;
    const boulderGeoA = createScannedBoulderGeometry(19, 1.5);
    const boulderGeoB = createScannedBoulderGeometry(73, 1.15);
    const rockMat = regCsm(
      new THREE.MeshStandardMaterial({
        map: scanned.rockAlbedo,
        normalMap: scanned.rockNormal,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughness: 0.88,
        metalness: 0.06,
      })
    );
    const rocksA = new THREE.InstancedMesh(boulderGeoA, rockMat, rockCount);
    const rocksB = new THREE.InstancedMesh(boulderGeoB, rockMat, rockCount);
    rocksA.castShadow = true;
    rocksA.receiveShadow = true;
    rocksB.castShadow = true;
    rocksB.receiveShadow = true;

    let rPlacedA = 0;
    let rPlacedB = 0;
    for (let attempt = 0; attempt < 900 && (rPlacedA < rockCount || rPlacedB < rockCount); attempt++) {
      const rx = minForestX + rand() * 310;
      const rz = -210 + rand() * 430;
      const proj = track.projectPoint(rx, rz);
      const absLat = Math.abs(proj.lateralOffsetM);
      if (absLat > proj.widthM * 0.5 + 8.5 && absLat < proj.widthM * 0.5 + 52) {
        const sc = 0.65 + rand() * 1.45;
        const groundY = theme === 'ridgeline' ? Math.max(-1.8, proj.sample.pos.y - 0.5) : -0.25;
        dummy.position.set(rx, groundY + 0.35 * sc, rz);
        dummy.rotation.set(rand() * 0.35, rand() * Math.PI * 2, rand() * 0.35);
        dummy.scale.set(sc * (0.9 + rand() * 0.4), sc * 0.72, sc * (0.9 + rand() * 0.4));
        dummy.updateMatrix();
        if (attempt % 2 === 0 && rPlacedA < rockCount) {
          rocksA.setMatrixAt(rPlacedA++, dummy.matrix);
        } else if (rPlacedB < rockCount) {
          rocksB.setMatrixAt(rPlacedB++, dummy.matrix);
        }
      }
    }
    rocksA.count = rPlacedA;
    rocksB.count = rPlacedB;
    group.add(rocksA);
    group.add(rocksB);
  }

  const csmKeepDynamic = new Set<THREE.Object3D>();
  if (csm) {
    for (const l of csm.lights) {
      csmKeepDynamic.add(l);
      csmKeepDynamic.add(l.target);
    }
  }

  // Disable per-frame matrix recomputation for all static track scenery!
  group.traverse((obj) => {
    if (obj !== sunLight && obj !== sunLight.target && !csmKeepDynamic.has(obj)) {
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
    }
  });

  return {
    group,
    racingLineMesh,
    sunLight,
    csm,
    sunDir,
    updateSunTarget(x: number, z: number) {
      if (csm) {
        csm.update();
      } else {
        const sx = Math.round(x * 2) * 0.5;
        const sz = Math.round(z * 2) * 0.5;
        sunLight.position.set(sx + 48, 66, sz + 38);
        sunLight.target.position.set(sx, 0, sz);
        sunLight.target.updateMatrixWorld();
      }
    },
    setRacingLineVisible(visible: boolean) {
      racingLineMesh.visible = visible;
    },
    setStartLights(redCount: number, greenGo: boolean) {
      for (let i = 0; i < 5; i++) {
        const m = startLightMats[i]!;
        const halo = startLightGlows[i]!;
        if (greenGo) {
          m.color.set('#22c55e');
          m.emissive.set('#22c55e');
          m.emissiveIntensity = 3.2;
          halo.material.color.set('#22c55e');
          halo.material.opacity = 0.85;
        } else if (i < redCount) {
          m.color.set('#ff2e2e');
          m.emissive.set('#ff1e1e');
          m.emissiveIntensity = 3.8;
          halo.material.color.set('#ff2e2e');
          halo.material.opacity = 0.9;
        } else {
          m.color.set('#2a0f14');
          m.emissive.set('#ff1e1e');
          m.emissiveIntensity = 0.08;
          halo.material.opacity = 0.0;
        }
      }
    },
    dispose() {
      if (csm) {
        csm.dispose();
      }
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      scene.remove(group);
    },
  };
}
