import * as THREE from 'three';
import { add3, scale3, type CompiledTrack } from '@apex/shared';
import { createProvingTextures } from './textures.js';

export interface TrackSceneHandle {
  group: THREE.Group;
  racingLineMesh: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  updateSunTarget(x: number, z: number): void;
  setRacingLineVisible(visible: boolean): void;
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
      ctx.fillStyle = ((x / sz + y / sz) % 2 === 0) ? '#f8fafc' : '#0f172a';
      ctx.fillRect(x, y, sz, sz);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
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
  ctx.fillRect(0, 0, 512, 12);
  ctx.fillRect(0, 116, 512, 12);
  ctx.fillStyle = fg;
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRibbonGeometry(
  track: CompiledTrack,
  getLeftRight: (i: number) => [number, number, number], // [leftOffset, rightOffset, yOffset]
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

export function buildTrackScene(scene: THREE.Scene, track: CompiledTrack): TrackSceneHandle {
  const group = new THREE.Group();
  scene.add(group);

  const tex = createProvingTextures();
  tex.asphaltMap.repeat.set(1, 1);
  tex.asphaltBump.repeat.set(1, 1);
  tex.grassMap.repeat.set(40, 40);
  tex.kerbMap.repeat.set(1, 1);

  // Golden morning Sunrise Sky & Fog
  scene.background = new THREE.Color('#93c5fd');
  scene.fog = new THREE.Fog('#fde6c4', 110, 420);

  const skyGeo = new THREE.SphereGeometry(480, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#1e40af') },
      horizonColor: { value: new THREE.Color('#fed7aa') },
      sunDir: { value: new THREE.Vector3(0.55, 0.35, 0.65).normalize() },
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
        float t = pow(max(dir.y, 0.0), 0.52);
        vec3 col = mix(horizonColor, topColor, t);
        float sunGlow = pow(max(dot(dir, sunDir), 0.0), 28.0);
        col += vec3(1.0, 0.88, 0.68) * sunGlow * 0.9;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(skyGeo, skyMat));

  // Sunrise Lighting
  const hemi = new THREE.HemisphereLight('#fef3c7', '#334155', 0.9);
  group.add(hemi);

  const sunLight = new THREE.DirectionalLight('#fff1d6', 2.6);
  sunLight.position.set(55, 68, 45);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 220;
  sunLight.shadow.camera.left = -52;
  sunLight.shadow.camera.right = 52;
  sunLight.shadow.camera.top = 52;
  sunLight.shadow.camera.bottom = -52;
  sunLight.shadow.bias = -0.0004;
  group.add(sunLight);
  group.add(sunLight.target);

  // 1. Wide Surrounding Grass Terrain
  const terrainGeo = new THREE.PlaneGeometry(900, 900);
  terrainGeo.rotateX(-Math.PI * 0.5);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: tex.grassMap,
    roughness: 0.94,
    metalness: 0.02,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.position.set(60, -0.18, -10);
  terrain.receiveShadow = true;
  group.add(terrain);

  // 2. Track Runoff Apron (matches spline elevation cleanly)
  const runoffGeo = buildRibbonGeometry(
    track,
    (i) => {
      const hw = track.samples[i]!.widthM * 0.5;
      return [-hw - 7.0, hw + 7.0, -0.025];
    },
    3,
    110
  );
  const runoffMat = new THREE.MeshStandardMaterial({
    map: tex.grassMap,
    roughness: 0.92,
  });
  const runoffMesh = new THREE.Mesh(runoffGeo, runoffMat);
  runoffMesh.receiveShadow = true;
  group.add(runoffMesh);

  // 3. Main Asphalt Road Surface (high-res micro-aggregate)
  const roadGeo = buildRibbonGeometry(
    track,
    (i) => {
      const hw = track.samples[i]!.widthM * 0.5;
      return [-hw, hw, 0.0];
    },
    2,
    180
  );
  const roadMat = new THREE.MeshStandardMaterial({
    map: tex.asphaltMap,
    bumpMap: tex.asphaltBump,
    bumpScale: 0.016,
    roughness: 0.74,
    metalness: 0.06,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // 4. Crisp White Track Edge Lines
  const whiteLineMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 });
  for (const side of [-1, 1]) {
    const lineGeo = buildRibbonGeometry(
      track,
      (i) => {
        const hw = track.samples[i]!.widthM * 0.5;
        return side < 0 ? [-hw, -hw + 0.16, 0.006] : [hw - 0.16, hw, 0.006];
      },
      1,
      60
    );
    const lineMesh = new THREE.Mesh(lineGeo, whiteLineMat);
    lineMesh.receiveShadow = true;
    group.add(lineMesh);
  }

  // 5. 3D FIA Red/White Kerbs along kerb zones
  const kerbMat = new THREE.MeshStandardMaterial({ map: tex.kerbMap, roughness: 0.62 });
  const kerbGeo = buildRibbonGeometry(
    track,
    (i) => {
      const s = track.samples[i]!;
      const hw = s.widthM * 0.5;
      const kz = track.getKerbAt(s.sFrac);
      // Put active side kerbs; if neither, hide cleanly below road
      if (kz.right > 0) return [hw, hw + kz.right, 0.018];
      if (kz.left > 0) return [-hw - kz.left, -hw, 0.018];
      return [0, 0, -0.4];
    },
    1,
    160
  );
  const kerbMesh = new THREE.Mesh(kerbGeo, kerbMat);
  kerbMesh.receiveShadow = true;
  group.add(kerbMesh);

  // Separate left-side kerbs for 'both' zones or clean non-collapsed segments
  const n = track.samples.length;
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
        const pA = add3(add3(s.pos, scale3(s.right, offA)), scale3(s.up, 0.022));
        const pB = add3(add3(s.pos, scale3(s.right, offB)), scale3(s.up, 0.022));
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
        const m = new THREE.Mesh(g, kerbMat);
        m.receiveShadow = true;
        group.add(m);
      }
    }
  }
  group.remove(kerbMesh);

  // 6. Racing Line Coach Ribbon (Green = full throttle, Amber/Red = braking)
  const coachPositions = new Float32Array((n + 1) * 2 * 3);
  const coachColors = new Float32Array((n + 1) * 2 * 3);
  const coachIndices: number[] = [];
  const colGreen = new THREE.Color('#22c55e');
  const colRed = new THREE.Color('#ef4444');
  const colAmber = new THREE.Color('#f59e0b');
  for (let i = 0; i <= n; i++) {
    const s = track.samples[i % n]!;
    const center = add3(s.pos, scale3(s.right, s.racingLineOffsetM));
    const pL = add3(add3(center, scale3(s.right, -0.32)), scale3(s.up, 0.015));
    const pR = add3(add3(center, scale3(s.right, 0.32)), scale3(s.up, 0.015));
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
      opacity: 0.42,
      depthWrite: false,
    })
  );
  group.add(racingLineMesh);

  // 7. Start/Finish Checkered Line, Gantry & Grandstand
  const sf = track.sampleAtS(0);
  const sfMat = new THREE.MeshStandardMaterial({ map: makeCheckeredTexture(), roughness: 0.5 });
  const sfLine = new THREE.Mesh(new THREE.PlaneGeometry(sf.widthM, 1.6), sfMat);
  sfLine.rotation.x = -Math.PI * 0.5;
  const sfYaw = Math.atan2(-sf.tangent.x, -sf.tangent.z);
  sfLine.rotation.z = sfYaw;
  sfLine.position.set(sf.pos.x, sf.pos.y + 0.012, sf.pos.z);
  sfLine.receiveShadow = true;
  group.add(sfLine);

  // Start/Finish Overhead Gantry
  const gantry = new THREE.Group();
  gantry.position.set(sf.pos.x, sf.pos.y, sf.pos.z);
  gantry.rotation.y = sfYaw;
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.7 });
  const halfSpan = sf.widthM * 0.5 + 1.2;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 4.8, 0.45), pillarMat);
    post.position.set(side * halfSpan, 2.4, 0);
    post.castShadow = true;
    gantry.add(post);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(halfSpan * 2 + 0.6, 1.25, 0.45),
    new THREE.MeshStandardMaterial({
      map: makeBannerTexture('SUNRISE CIRCUIT · GP', '#0f172a', '#f8fafc'),
      roughness: 0.35,
    })
  );
  banner.position.set(0, 4.4, 0);
  banner.castShadow = true;
  gantry.add(banner);
  group.add(gantry);

  // Main-Straight Grandstand (Concept Sheet Track 1 detail!)
  const gsSample = track.sampleAtS(track.totalLengthM * 0.05);
  const gsGroup = new THREE.Group();
  const gsPos = add3(gsSample.pos, scale3(gsSample.right, -gsSample.widthM * 0.5 - 12));
  gsGroup.position.set(gsPos.x, gsPos.y, gsPos.z);
  gsGroup.rotation.y = Math.atan2(-gsSample.tangent.x, -gsSample.tangent.z);

  const standBase = new THREE.Mesh(
    new THREE.BoxGeometry(6.5, 4.2, 46),
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.7 })
  );
  standBase.position.set(-2.5, 2.1, 0);
  standBase.castShadow = true;
  standBase.receiveShadow = true;
  gsGroup.add(standBase);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(8.5, 0.35, 48),
    new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.35, metalness: 0.4 })
  );
  roof.position.set(-1.5, 5.8, 0);
  roof.rotation.z = -0.1;
  roof.castShadow = true;
  gsGroup.add(roof);

  for (let row = 0; row < 4; row++) {
    const tier = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.5, 44),
      new THREE.MeshStandardMaterial({ color: row % 2 === 0 ? '#e2e8f0' : '#f97316', roughness: 0.5 })
    );
    tier.position.set(0.4 - row * 1.1, 1.0 + row * 0.9, 0);
    gsGroup.add(tier);
  }
  group.add(gsGroup);

  // 8. Instanced Tire-Wall Barriers along outer track perimeter
  const barrierSpacingStep = 3; // every ~4.5 m
  const barrierPositions: Array<{ pos: THREE.Vector3; isRed: boolean }> = [];
  for (let i = 0; i < n; i += barrierSpacingStep) {
    const s = track.samples[i]!;
    const out = s.widthM * 0.5 + 6.9;
    const isRed = Math.floor(i / barrierSpacingStep) % 2 === 0;
    for (const side of [-1, 1]) {
      const p = add3(s.pos, scale3(s.right, side * out));
      barrierPositions.push({ pos: new THREE.Vector3(p.x, p.y + 0.38, p.z), isRed });
    }
  }
  const redTotal = barrierPositions.filter((b) => b.isRed).length;
  const whiteTotal = barrierPositions.length - redTotal;
  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.76, 12);
  const redTires = new THREE.InstancedMesh(
    tireGeo,
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.65 }),
    redTotal
  );
  const whiteTires = new THREE.InstancedMesh(
    tireGeo,
    new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.65 }),
    whiteTotal
  );
  const dummy = new THREE.Object3D();
  let ri = 0;
  let wi = 0;
  for (const b of barrierPositions) {
    dummy.position.copy(b.pos);
    dummy.updateMatrix();
    if (b.isRed) redTires.setMatrixAt(ri++, dummy.matrix);
    else whiteTires.setMatrixAt(wi++, dummy.matrix);
  }
  redTires.castShadow = true;
  whiteTires.castShadow = true;
  group.add(redTires);
  group.add(whiteTires);

  // 9. Instanced Pine / Cypress Trees around the outside of the venue
  const treeCount = 110;
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 8);
  const crownGeo = new THREE.ConeGeometry(2.4, 7.5, 9);
  const trunks = new THREE.InstancedMesh(
    trunkGeo,
    new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.9 }),
    treeCount
  );
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: '#166534', roughness: 0.85 }),
    treeCount
  );
  let tPlaced = 0;
  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let attempt = 0; attempt < 900 && tPlaced < treeCount; attempt++) {
    const tx = -80 + rand() * 300;
    const tz = -220 + rand() * 400;
    const proj = track.projectPoint(tx, tz);
    if (Math.abs(proj.lateralOffsetM) > proj.widthM * 0.5 + 14) {
      const sc = 0.8 + rand() * 0.7;
      dummy.position.set(tx, 1.5 * sc - 0.15, tz);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(tPlaced, dummy.matrix);

      dummy.position.set(tx, 5.5 * sc - 0.15, tz);
      dummy.updateMatrix();
      crowns.setMatrixAt(tPlaced, dummy.matrix);
      tPlaced++;
    }
  }
  trunks.count = tPlaced;
  crowns.count = tPlaced;
  trunks.castShadow = true;
  crowns.castShadow = true;
  group.add(trunks);
  group.add(crowns);

  return {
    group,
    racingLineMesh,
    sunLight,
    updateSunTarget(x: number, z: number) {
      sunLight.position.set(x + 48, 66, z + 38);
      sunLight.target.position.set(x, 0, z);
      sunLight.target.updateMatrixWorld();
    },
    setRacingLineVisible(visible: boolean) {
      racingLineMesh.visible = visible;
    },
    dispose() {
      scene.remove(group);
    },
  };
}
