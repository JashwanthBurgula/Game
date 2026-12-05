import * as THREE from 'three';

function makeCanvas(size = 512): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export interface ProvingTextures {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  wetMap: THREE.CanvasTexture;
  kerbMap: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
}

export function createProvingTextures(): ProvingTextures {
  // 1. High-contrast micro-aggregate Asphalt (crucial for speed perception at 10 cm eye height)
  const [aCanvas, aCtx] = makeCanvas(512);
  const [bCanvas, bCtx] = makeCanvas(512);
  aCtx.fillStyle = '#252932';
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  // Deterministic PRNG for crisp aggregate grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 24000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 0.7 + rand() * 1.8;
    const v = 26 + Math.floor(rand() * 34);
    aCtx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    aCtx.fillRect(x, y, r, r);

    const bv = 95 + Math.floor(rand() * 75);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, r, r);
  }

  // Subtle racing rubber streaks
  aCtx.fillStyle = 'rgba(15, 17, 22, 0.25)';
  aCtx.fillRect(110, 0, 42, 512);
  aCtx.fillRect(350, 0, 42, 512);

  // 2. Wet Asphalt (dark glossy sheen)
  const [wCanvas, wCtx] = makeCanvas(256);
  wCtx.fillStyle = '#141922';
  wCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = 14 + Math.floor(rand() * 22);
    wCtx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
    wCtx.fillRect(x, y, 1.4, 1.4);
  }

  // 3. FIA Red/White Kerb
  const [kCanvas, kCtx] = makeCanvas(256);
  kCtx.fillStyle = '#dc2626';
  kCtx.fillRect(0, 0, 256, 128);
  kCtx.fillStyle = '#f8fafc';
  kCtx.fillRect(0, 128, 256, 128);
  // Subtle rumble bevels
  kCtx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < 256; y += 32) {
    kCtx.fillRect(0, y, 256, 4);
  }

  // 4. Stylized-PBR Grass
  const [gCanvas, gCtx] = makeCanvas(256);
  gCtx.fillStyle = '#2d5a27';
  gCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const g = 70 + Math.floor(rand() * 48);
    gCtx.fillStyle = `rgb(${Math.floor(g * 0.48)},${g},${Math.floor(g * 0.42)})`;
    gCtx.fillRect(x, y, 2, 4);
  }

  // 5. Gravel Trap
  const [grCanvas, grCtx] = makeCanvas(256);
  grCtx.fillStyle = '#9b8d79';
  grCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 7500; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 1.5 + rand() * 2.5;
    const l = 115 + Math.floor(rand() * 65);
    grCtx.fillStyle = `rgb(${l},${Math.floor(l * 0.92)},${Math.floor(l * 0.8)})`;
    grCtx.fillRect(x, y, r, r);
  }

  return {
    asphaltMap: finalizeTexture(aCanvas, 110, 110, true),
    asphaltBump: finalizeTexture(bCanvas, 110, 110, false),
    wetMap: finalizeTexture(wCanvas, 4, 40, true),
    kerbMap: finalizeTexture(kCanvas, 1, 70, true),
    grassMap: finalizeTexture(gCanvas, 6, 44, true),
    gravelMap: finalizeTexture(grCanvas, 6, 44, true),
  };
}
