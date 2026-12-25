import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface ScannedAssetPack {
  asphaltAlbedo: THREE.CanvasTexture;
  asphaltHeight: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  barkAlbedo: THREE.CanvasTexture;
  barkNormal: THREE.CanvasTexture;
  leafAlbedo: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockNormal: THREE.CanvasTexture;
  carbonNormal: THREE.CanvasTexture;
}

let cachedPack: ScannedAssetPack | null = null;

function hash2(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

function fbmTileable(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(u * freq, v * freq, freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / (norm || 1);
}

function heightBufferToNormalCanvas(heights: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp]! - heights[y * size + xm]!) * strength;
      const dy = (heights[yp * size + x]! - heights[ym * size + x]!) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function finalizeTex(
  c: HTMLCanvasElement,
  repX: number,
  repY: number,
  srgb: boolean
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Synthesizes photogrammetry-style scanned surface maps (albedo, height, normal, roughness, leaf cards)
 * once per session with deterministic seeded micro-detail.
 */
export function getScannedAssetPack(): ScannedAssetPack {
  if (cachedPack) return cachedPack;

  // 1. Scanned Asphalt (256x256 tileable aggregate + tar cracks + wheel grooves for POM)
  const aSz = 256;
  const aHeights = new Float32Array(aSz * aSz);
  const aC = document.createElement('canvas');
  const hC = document.createElement('canvas');
  const rC = document.createElement('canvas');
  aC.width = hC.width = rC.width = aSz;
  aC.height = hC.height = rC.height = aSz;
  const aCtx = aC.getContext('2d')!;
  const hCtx = hC.getContext('2d')!;
  const rCtx = rC.getContext('2d')!;
  const aImg = aCtx.createImageData(aSz, aSz);
  const hImg = hCtx.createImageData(aSz, aSz);
  const rImg = rCtx.createImageData(aSz, aSz);

  for (let y = 0; y < aSz; y++) {
    const v = y / aSz;
    for (let x = 0; x < aSz; x++) {
      const u = x / aSz;
      const idx = (y * aSz + x) * 4;
      const macro = fbmTileable(u, v, 4, 3, 101);
      const grain = fbmTileable(u, v, 32, 2, 203);
      const pebbles = hash2(x, y, 307);

      // Photogrammetry-style hairline asphalt crack seam
      const crackWave = Math.sin(u * Math.PI * 2 * 2 + macro * 5.2) * 0.12 + 0.5;
      const crackDist = Math.abs(v - crackWave);
      const crackMask = crackDist < 0.014 ? 1 - crackDist / 0.014 : 0;

      // Aggregate bump height [0..1]
      const h = Math.max(
        0,
        Math.min(1, 0.52 + (macro - 0.5) * 0.25 + (grain - 0.5) * 0.32 + (pebbles - 0.5) * 0.22 - crackMask * 0.45)
      );
      aHeights[y * aSz + x] = h;

      const lum = Math.round(28 + h * 46 + (pebbles > 0.88 ? 14 : 0) - crackMask * 18);
      aImg.data[idx] = lum;
      aImg.data[idx + 1] = lum + 2;
      aImg.data[idx + 2] = lum + 6;
      aImg.data[idx + 3] = 255;

      const hByte = Math.round(h * 255);
      hImg.data[idx] = hByte;
      hImg.data[idx + 1] = hByte;
      hImg.data[idx + 2] = hByte;
      hImg.data[idx + 3] = 255;

      const rough = Math.round(145 + (1 - h) * 75 - macro * 28);
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // 2. Scanned Tree Bark (128x128 vertical ridges + lichen patches + normal map)
  const bSz = 128;
  const bHeights = new Float32Array(bSz * bSz);
  const bC = document.createElement('canvas');
  bC.width = bC.height = bSz;
  const bCtx = bC.getContext('2d')!;
  const bImg = bCtx.createImageData(bSz, bSz);
  for (let y = 0; y < bSz; y++) {
    const v = y / bSz;
    for (let x = 0; x < bSz; x++) {
      const u = x / bSz;
      const idx = (y * bSz + x) * 4;
      const ridge = fbmTileable(u * 2.5, v * 0.5, 8, 3, 512);
      const fine = fbmTileable(u, v, 16, 2, 777);
      const furrow = Math.pow(ridge, 1.35);
      const moss = Math.max(0, fbmTileable(u, v, 4, 2, 911) - 0.62) * 2.2;
      bHeights[y * bSz + x] = furrow * 0.8 + fine * 0.2;

      bImg.data[idx] = Math.round(48 + furrow * 52 - moss * 14);
      bImg.data[idx + 1] = Math.round(34 + furrow * 38 + moss * 34);
      bImg.data[idx + 2] = Math.round(24 + furrow * 25 - moss * 10);
      bImg.data[idx + 3] = 255;
    }
  }
  bCtx.putImageData(bImg, 0, 0);
  const bNormC = heightBufferToNormalCanvas(bHeights, bSz, 3.8);

  // 3. Scanned Botanical Foliage Cluster Card (256x256 alpha-cutout leaf cluster)
  const lC = document.createElement('canvas');
  lC.width = lC.height = 256;
  const lCtx = lC.getContext('2d')!;
  lCtx.clearRect(0, 0, 256, 256);

  // Subtle woody twigs behind leaf cluster
  lCtx.strokeStyle = '#3f2e21';
  lCtx.lineWidth = 4;
  lCtx.beginPath();
  lCtx.moveTo(128, 248);
  lCtx.quadraticCurveTo(126, 150, 128, 42);
  lCtx.moveTo(128, 175);
  lCtx.lineTo(54, 118);
  lCtx.moveTo(128, 138);
  lCtx.lineTo(205, 92);
  lCtx.stroke();

  const leafGreens = ['#166534', '#15803d', '#16a34a', '#22c55e', '#4d7c0f', '#3f6212'];
  for (let i = 0; i < 62; i++) {
    const r1 = hash2(i, 1, 888);
    const r2 = hash2(i, 2, 888);
    const r3 = hash2(i, 3, 888);
    const cx = 128 + (r1 - 0.5) * 168;
    const cy = 124 + (r2 - 0.5) * 172;
    const distNorm = Math.hypot(cx - 128, cy - 124) / 118;
    if (distNorm > 0.96) continue;
    const ang = r3 * Math.PI * 2;
    const lw = 14 + r1 * 12;
    const lh = 26 + r2 * 16;

    lCtx.save();
    lCtx.translate(cx, cy);
    lCtx.rotate(ang);
    lCtx.fillStyle = leafGreens[i % leafGreens.length]!;
    lCtx.beginPath();
    lCtx.moveTo(0, -lh * 0.5);
    lCtx.quadraticCurveTo(lw * 0.65, 0, 0, lh * 0.5);
    lCtx.quadraticCurveTo(-lw * 0.65, 0, 0, -lh * 0.5);
    lCtx.fill();

    // Central leaf midrib highlight
    lCtx.strokeStyle = 'rgba(190, 242, 100, 0.35)';
    lCtx.lineWidth = 1.4;
    lCtx.beginPath();
    lCtx.moveTo(0, -lh * 0.42);
    lCtx.lineTo(0, lh * 0.42);
    lCtx.stroke();
    lCtx.restore();
  }

  // 4. Scanned Cliff / Trackside Boulder Texture (128x128 stratified granite + moss crevices)
  const rSz = 128;
  const rkHeights = new Float32Array(rSz * rSz);
  const rkC = document.createElement('canvas');
  rkC.width = rkC.height = rSz;
  const rkCtx = rkC.getContext('2d')!;
  const rkImg = rkCtx.createImageData(rSz, rSz);
  for (let y = 0; y < rSz; y++) {
    const v = y / rSz;
    for (let x = 0; x < rSz; x++) {
      const u = x / rSz;
      const idx = (y * rSz + x) * 4;
      const strata = fbmTileable(u * 0.8, v * 2.4, 6, 3, 1409);
      const grit = fbmTileable(u, v, 24, 2, 1511);
      const h = strata * 0.72 + grit * 0.28;
      rkHeights[y * rSz + x] = h;
      const moss = h < 0.36 ? (0.36 - h) * 2.4 : 0;
      const base = 76 + h * 74;
      rkImg.data[idx] = Math.round(base - moss * 34);
      rkImg.data[idx + 1] = Math.round(base + 3 + moss * 22);
      rkImg.data[idx + 2] = Math.round(base + 6 - moss * 36);
      rkImg.data[idx + 3] = 255;
    }
  }
  rkCtx.putImageData(rkImg, 0, 0);
  const rkNormC = heightBufferToNormalCanvas(rkHeights, rSz, 4.2);

  // 5. Photogrammetry Carbon Weave Normal Map (64x64)
  const cbSz = 64;
  const cbHeights = new Float32Array(cbSz * cbSz);
  for (let y = 0; y < cbSz; y++) {
    for (let x = 0; x < cbSz; x++) {
      const cellX = Math.floor(x / 8);
      const cellY = Math.floor(y / 8);
      const lx = (x % 8) / 8;
      const ly = (y % 8) / 8;
      const over = (cellX + cellY) % 2 === 0;
      cbHeights[y * cbSz + x] = over
        ? Math.sin(lx * Math.PI) * 0.75 + 0.2
        : Math.sin(ly * Math.PI) * 0.75 + 0.2;
    }
  }
  const cbNormC = heightBufferToNormalCanvas(cbHeights, cbSz, 2.5);

  cachedPack = {
    asphaltAlbedo: finalizeTex(aC, 1, 1, true),
    asphaltHeight: finalizeTex(hC, 1, 1, false),
    asphaltRoughness: finalizeTex(rC, 1, 1, false),
    barkAlbedo: finalizeTex(bC, 1, 2, true),
    barkNormal: finalizeTex(bNormC, 1, 2, false),
    leafAlbedo: finalizeTex(lC, 1, 1, true),
    rockAlbedo: finalizeTex(rkC, 2, 2, true),
    rockNormal: finalizeTex(rkNormC, 2, 2, false),
    carbonNormal: finalizeTex(cbNormC, 8, 8, false),
  };
  return cachedPack;
}

/**
 * Generates an organic photogrammetry-scanned irregular boulder geometry with fractured facets & smooth strata.
 */
export function createScannedBoulderGeometry(seed = 17, radius = 1.6): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position!;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = Math.sin(x * 1.9 + seed) * Math.cos(z * 1.7 - seed * 0.5) * 0.28;
    const n2 = Math.sin(y * 3.1 + x * 2.3 + seed * 1.7) * 0.14;
    const scale = 1.0 + n1 + n2;
    // Flatten underside so boulders sit naturally in the terrain
    const sy = y < 0 ? y * 0.55 : y * (0.72 + Math.abs(n1) * 0.35);
    pos.setXYZ(i, x * scale * 1.25, sy, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates organic photogrammetry-style scanned tree trunk (roots + forked limbs) and
 * intersecting multi-card botanical canopy clusters.
 */
export function createScannedTreeGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
} {
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainStem = new THREE.CylinderGeometry(0.16, 0.36, 3.6, 8);
  mainStem.translate(0, 1.8, 0);
  trunkParts.push(mainStem.toNonIndexed());
  mainStem.dispose();

  const branchSpecs = [
    { x: 0.45, y: 2.9, z: 0.15, rx: 0.2, rz: -0.65, len: 1.7 },
    { x: -0.42, y: 3.1, z: -0.18, rx: -0.25, rz: 0.62, len: 1.55 },
    { x: 0.12, y: 3.3, z: -0.4, rx: -0.58, rz: 0.12, len: 1.4 },
  ];
  for (const b of branchSpecs) {
    const br = new THREE.CylinderGeometry(0.06, 0.13, b.len, 6);
    br.rotateX(b.rx);
    br.rotateZ(b.rz);
    br.translate(b.x, b.y, b.z);
    trunkParts.push(br.toNonIndexed());
    br.dispose();
  }
  const trunkGeo = mergeGeometries(trunkParts, false)!;
  for (const p of trunkParts) p.dispose();

  // Overlapping crossed foliage cards at varied pitch/yaw for dense 3D volumetric silhouette
  const canopyParts: THREE.BufferGeometry[] = [];
  const clusterOffsets = [
    { x: 0, y: 4.5, z: 0, s: 3.2 },
    { x: 0.9, y: 3.9, z: 0.35, s: 2.5 },
    { x: -0.85, y: 4.1, z: -0.3, s: 2.6 },
    { x: 0.15, y: 4.0, z: -0.85, s: 2.4 },
    { x: -0.2, y: 5.3, z: 0.15, s: 2.2 },
  ];
  const cardAngles = [0, Math.PI / 3, (2 * Math.PI) / 3];
  for (const cl of clusterOffsets) {
    for (const ang of cardAngles) {
      const card = new THREE.PlaneGeometry(cl.s, cl.s);
      card.rotateX((ang - 1.0) * 0.28);
      card.rotateY(ang);
      card.translate(cl.x, cl.y, cl.z);
      canopyParts.push(card.toNonIndexed());
      card.dispose();
    }
    const cap = new THREE.PlaneGeometry(cl.s * 0.92, cl.s * 0.92);
    cap.rotateX(-Math.PI * 0.42);
    cap.translate(cl.x, cl.y + cl.s * 0.18, cl.z);
    canopyParts.push(cap.toNonIndexed());
    cap.dispose();
  }
  const canopyGeo = mergeGeometries(canopyParts, false)!;
  for (const p of canopyParts) p.dispose();

  return { trunkGeo, canopyGeo };
}
