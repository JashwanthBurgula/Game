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

let cachedProvingTextures: ProvingTextures | null = null;

/**
 * Generates high-contrast micro-aggregate PBR textures once via direct ImageData writes (< 8 ms).
 */
export function createProvingTextures(): ProvingTextures {
  if (cachedProvingTextures) {
    return cachedProvingTextures;
  }

  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed;
  };

  // 1. Crisp Micro-Aggregate Asphalt + Bump Map (512x512 via ImageData pixel buffer)
  const [aCanvas, aCtx] = makeCanvas(512);
  const [bCanvas, bCtx] = makeCanvas(512);
  const aImg = aCtx.createImageData(512, 512);
  const bImg = bCtx.createImageData(512, 512);
  const aData = aImg.data;
  const bData = bImg.data;

  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const idx = (y * 512 + x) * 4;
      const r = (nextRand() >>> 16) & 255;
      const speck = (r & 31) - 10;
      const groove =
        (x > 106 && x < 156) || (x > 346 && x < 396) ? -7 : 0;
      const micro = r > 228 ? 16 : r < 24 ? -10 : 0;
      const lum = Math.max(18, Math.min(82, 42 + speck + micro + groove));

      aData[idx] = lum;
      aData[idx + 1] = lum + 2;
      aData[idx + 2] = lum + 6;
      aData[idx + 3] = 255;

      const bump = Math.max(40, Math.min(220, 128 + speck * 3 + micro * 2));
      bData[idx] = bump;
      bData[idx + 1] = bump;
      bData[idx + 2] = bump;
      bData[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // 2. Dark Glossy Wet Asphalt (256x256)
  const [wCanvas, wCtx] = makeCanvas(256);
  const wImg = wCtx.createImageData(256, 256);
  const wData = wImg.data;
  for (let i = 0; i < 256 * 256; i++) {
    const idx = i * 4;
    const r = (nextRand() >>> 16) & 31;
    const v = 16 + r;
    wData[idx] = v;
    wData[idx + 1] = v + 4;
    wData[idx + 2] = v + 11;
    wData[idx + 3] = 255;
  }
  wCtx.putImageData(wImg, 0, 0);

  // 3. FIA Red/White Rumble Kerb (256x256)
  const [kCanvas, kCtx] = makeCanvas(256);
  kCtx.fillStyle = '#dc2626';
  kCtx.fillRect(0, 0, 256, 128);
  kCtx.fillStyle = '#f8fafc';
  kCtx.fillRect(0, 128, 256, 128);
  kCtx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 256; y += 32) {
    kCtx.fillRect(0, y, 256, 5);
  }

  // 4. Stylized-PBR Turf & Grass (256x256)
  const [gCanvas, gCtx] = makeCanvas(256);
  const gImg = gCtx.createImageData(256, 256);
  const gData = gImg.data;
  for (let y = 0; y < 256; y++) {
    const stripe = (y >> 4) & 1 ? 6 : -4;
    for (let x = 0; x < 256; x++) {
      const idx = (y * 256 + x) * 4;
      const r = (nextRand() >>> 16) & 31;
      const g = Math.max(55, Math.min(130, 82 + r + stripe));
      gData[idx] = Math.round(g * 0.45);
      gData[idx + 1] = g;
      gData[idx + 2] = Math.round(g * 0.38);
      gData[idx + 3] = 255;
    }
  }
  gCtx.putImageData(gImg, 0, 0);

  // 5. Gravel Trap (256x256)
  const [grCanvas, grCtx] = makeCanvas(256);
  const grImg = grCtx.createImageData(256, 256);
  const grData = grImg.data;
  for (let i = 0; i < 256 * 256; i++) {
    const idx = i * 4;
    const r = (nextRand() >>> 16) & 63;
    const l = 112 + r;
    grData[idx] = l;
    grData[idx + 1] = Math.round(l * 0.92);
    grData[idx + 2] = Math.round(l * 0.78);
    grData[idx + 3] = 255;
  }
  grCtx.putImageData(grImg, 0, 0);

  cachedProvingTextures = {
    asphaltMap: finalizeTexture(aCanvas, 32, 32, true),
    asphaltBump: finalizeTexture(bCanvas, 32, 32, false),
    wetMap: finalizeTexture(wCanvas, 20, 20, true),
    kerbMap: finalizeTexture(kCanvas, 1, 24, true),
    grassMap: finalizeTexture(gCanvas, 45, 45, true),
    gravelMap: finalizeTexture(grCanvas, 20, 20, true),
  };
  return cachedProvingTextures;
}
