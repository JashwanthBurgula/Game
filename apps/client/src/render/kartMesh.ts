import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CSM } from 'three/examples/jsm/csm/CSM.js';
import type { KartConfig, KartTelemetry } from '@apex/shared';
import { getScannedAssetPack } from './scannedAssets.js';
import { applyClearcoatFlakeShader, setupCsmMaterialSafe } from './shaders.js';

export interface DashDisplayData {
  lapText: string;
  deltaText: string;
  deltaPositive: boolean;
}

export interface KartVisualRig {
  root: THREE.Group;
  steeringWheelGroup: THREE.Group;
  wheelPivotFL: THREE.Group;
  wheelPivotFR: THREE.Group;
  wheelMeshFL: THREE.Group;
  wheelMeshFR: THREE.Group;
  wheelMeshRL: THREE.Group;
  wheelMeshRR: THREE.Group;
  driverHeadGroup: THREE.Group;
  wheelLocalOffsets: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  exhaustLocalPos: THREE.Vector3;
  updateFromTelemetry(tel: KartTelemetry, config: KartConfig, dash?: DashDisplayData): void;
  setHeadVisible(visible: boolean): void;
  setNameplate(name: string, accentHex?: string): void;
  setDynamicEnvMap(env: THREE.Texture | null): void;
  bindCsm(csm: CSM | null): void;
}

let cachedCarbonTex: THREE.CanvasTexture | null = null;
function getCarbonTexture(): THREE.CanvasTexture {
  if (cachedCarbonTex) return cachedCarbonTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f141c';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = (x + y) % 16 === 0 ? '#1e2633' : '#090c12';
      ctx.fillRect(x, y, 7, 4);
      ctx.fillStyle = (x + y) % 16 === 0 ? '#141a24' : '#263040';
      ctx.fillRect(x, y + 4, 7, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCarbonTex = tex;
  return tex;
}

let cachedContactShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTexture(): THREE.CanvasTexture {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 16, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.80)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.45)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  cachedContactShadowTex = tex;
  return tex;
}

let cachedGlowSpriteTex: THREE.CanvasTexture | null = null;
export function getGlowSpriteTexture(): THREE.CanvasTexture {
  if (cachedGlowSpriteTex) return cachedGlowSpriteTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGlowSpriteTex = tex;
  return tex;
}

let cachedTireTreadTex: THREE.CanvasTexture | null = null;
function getTireTreadTexture(): THREE.CanvasTexture {
  if (cachedTireTreadTex) return cachedTireTreadTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#15181e';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#1f242e';
  ctx.fillRect(14, 0, 100, 64);
  for (let y = 0; y < 64; y += 8) {
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(0, y, 128, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedTireTreadTex = tex;
  return tex;
}

function makeNumberPlateTexture(numStr: string, bgHex: string, fgHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = fgHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 112, 112);
  ctx.fillStyle = fgHex;
  ctx.font = 'bold 74px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numStr, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3(1, 1, 1);

function pushTransformed(
  bucket: THREE.BufferGeometry[],
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): void {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (g.getAttribute('tangent')) g.deleteAttribute('tangent');
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _pos.set(x, y, z);
  _mat4.compose(_pos, _quat, _scl);
  g.applyMatrix4(_mat4);
  bucket.push(g);
}

function finalizeMerged(
  bucket: THREE.BufferGeometry[],
  mat: THREE.Material,
  parent: THREE.Object3D,
  castShadow: boolean
): void {
  if (bucket.length === 0) return;
  const merged = mergeGeometries(bucket, false);
  for (const b of bucket) b.dispose();
  if (!merged) return;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function makeExtrudedNoseGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.24, 0);
  shape.lineTo(0.24, 0);
  shape.lineTo(0.20, 0.34);
  shape.quadraticCurveTo(0, 0.47, -0.20, 0.34);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.026,
    bevelSize: 0.026,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeSidePodGeometry(width: number, length: number): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const hl = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hl + 0.07);
  shape.quadraticCurveTo(-hw, -hl, 0, -hl);
  shape.quadraticCurveTo(hw, -hl, hw, -hl + 0.07);
  shape.lineTo(hw * 1.06, hl - 0.07);
  shape.quadraticCurveTo(hw, hl, 0, hl);
  shape.quadraticCurveTo(-hw, hl, -hw * 1.06, hl - 0.07);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.115,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeTire(
  radius: number,
  width: number,
  hasBrakeDisc: boolean,
  ghost: boolean
): THREE.Group {
  const grp = new THREE.Group();

  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#171a20',
    map: ghost ? null : getTireTreadTexture(),
    roughness: 0.46,
    metalness: 0.08,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });

  // Merge rubber cylinder + 2 shoulders into 1 draw call
  const rubberBucket: THREE.BufferGeometry[] = [];
  const tireCyl = new THREE.CylinderGeometry(radius, radius, width, 20);
  pushTransformed(rubberBucket, tireCyl, 0, 0, 0, 0, 0, Math.PI * 0.5);
  tireCyl.dispose();

  const ringGeo = new THREE.TorusGeometry(radius * 0.78, radius * 0.11, 6, 18);
  for (const s of [-1, 1]) {
    pushTransformed(rubberBucket, ringGeo, s * (width * 0.36), 0, 0, 0, Math.PI * 0.5, 0);
  }
  ringGeo.dispose();
  finalizeMerged(rubberBucket, rubberMat, grp, !ghost);

  // Merge bright billet rim + hub + brake disc into 1 draw call
  const rimBucket: THREE.BufferGeometry[] = [];
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.22,
    metalness: 0.9,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  const rimCyl = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.008, 16);
  pushTransformed(rimBucket, rimCyl, 0, 0, 0, 0, 0, Math.PI * 0.5);
  rimCyl.dispose();

  const spokeGeo = new THREE.BoxGeometry(width + 0.012, radius * 0.88, 0.015);
  for (let s = 0; s < 5; s++) {
    pushTransformed(rimBucket, spokeGeo, 0, 0, 0, (s * Math.PI) / 5, 0, 0);
  }
  spokeGeo.dispose();

  if (hasBrakeDisc && !ghost) {
    const discGeo = new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, 0.012, 16);
    pushTransformed(rimBucket, discGeo, 0, 0, 0, 0, 0, Math.PI * 0.5);
    discGeo.dispose();
  }
  finalizeMerged(rimBucket, rimMat, grp, false);

  if (!ghost) {
    const yellowBucket: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const bandGeo = new THREE.RingGeometry(radius * 0.62, radius * 0.675, 20);
      pushTransformed(yellowBucket, bandGeo, s * (width * 0.506), 0, 0, 0, s * Math.PI * 0.5, 0);
      bandGeo.dispose();
    }
    finalizeMerged(yellowBucket, new THREE.MeshBasicMaterial({ color: '#facc15' }), grp, false);
  }

  return grp;
}

export function createKartVisualRig(
  config: KartConfig,
  liveryIndex = 0,
  options?: { isGhost?: boolean; raceNumber?: string }
): KartVisualRig {
  const ghost = options?.isGhost ?? false;
  const livery = config.liveries[liveryIndex] ?? config.liveries[0]!;
  const root = new THREE.Group();

  const scanned = getScannedAssetPack();

  // Feature 2 & 3: Clearcoat Flake Shader + Dynamic EnvMap Reflection Materials
  const primaryMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.35 })
    : new THREE.MeshPhysicalMaterial({
        color: livery.primaryHex,
        roughness: 0.22,
        metalness: 0.44,
        clearcoat: 1.0,
        clearcoatRoughness: 0.055,
        reflectivity: 0.95,
        envMapIntensity: 1.75,
      });

  if (!ghost && primaryMat instanceof THREE.MeshPhysicalMaterial) {
    applyClearcoatFlakeShader(primaryMat, { flakeScale: 165.0, flakeStrength: 0.065 });
  }

  const secondaryMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#0284c7', transparent: true, opacity: 0.3 })
    : new THREE.MeshStandardMaterial({
        color: livery.secondaryHex,
        map: getCarbonTexture(),
        normalMap: scanned.carbonNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.34,
        metalness: 0.42,
        envMapIntensity: 1.25,
      });

  const accentMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.4 })
    : new THREE.MeshPhysicalMaterial({
        color: livery.accentHex,
        roughness: 0.20,
        metalness: 0.52,
        clearcoat: 0.85,
        clearcoatRoughness: 0.07,
        envMapIntensity: 1.5,
      });

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.16,
    metalness: 0.94,
    envMapIntensity: 1.65,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const suitMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.72,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const bodyOrigin = new THREE.Group();
  root.add(bodyOrigin);

  const floorY = -config.cogHeightM + 0.095;
  const frontZ = -config.cogRearBias * config.wheelbaseM;
  const rearZ = (1 - config.cogRearBias) * config.wheelbaseM;

  // Ground AO Contact Shadow Decal
  if (!ghost) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(config.rearTrackM + 0.42, config.wheelbaseM + 0.82),
      new THREE.MeshBasicMaterial({
        map: getContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.86,
      })
    );
    shadowPlane.rotation.x = -Math.PI * 0.5;
    shadowPlane.position.set(0, -config.cogHeightM + 0.012, -0.05);
    bodyOrigin.add(shadowPlane);
  }

  // Merged Material Buckets for Static Bodywork (crushes ~38 draw calls down to 4!)
  const primaryBucket: THREE.BufferGeometry[] = [];
  const secondaryBucket: THREE.BufferGeometry[] = [];
  const accentBucket: THREE.BufferGeometry[] = [];
  const steelBucket: THREE.BufferGeometry[] = [];
  const suitBucket: THREE.BufferGeometry[] = [];

  // Floorpan & rails
  const floorGeo = new THREE.BoxGeometry(0.44, 0.024, config.wheelbaseM + 0.38);
  pushTransformed(secondaryBucket, floorGeo, 0, floorY, -0.05);
  floorGeo.dispose();

  const railGeo = new THREE.CylinderGeometry(0.017, 0.017, config.wheelbaseM + 0.44, 10);
  for (const sx of [-0.215, 0.215]) {
    pushTransformed(steelBucket, railGeo, sx, floorY + 0.026, -0.04, Math.PI * 0.5);
  }
  railGeo.dispose();

  if (!ghost) {
    const hoopGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.38, 8);
    for (const sx of [-1, 1]) {
      pushTransformed(steelBucket, hoopGeo, sx * 0.11, floorY + 0.19, frontZ + 0.25, -0.35, 0, sx * 0.34);
    }
    hoopGeo.dispose();

    // Translucent-look racing amber fuel tank (fast Standard PBR, zero extra scene render!)
    const tankMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.14, 0.18),
      new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.26, metalness: 0.15 })
    );
    tankMesh.position.set(0, floorY + 0.085, frontZ + 0.24);
    bodyOrigin.add(tankMesh);

    const masterCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.095, 8).rotateX(Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.3, metalness: 0.6 })
    );
    masterCyl.position.set(0.045, floorY + 0.052, frontZ + 0.13);
    bodyOrigin.add(masterCyl);

    const pedalGeo = new THREE.BoxGeometry(0.048, 0.105, 0.015);
    for (const px of [-0.145, 0.145]) {
      pushTransformed(steelBucket, pedalGeo, px, floorY + 0.08, frontZ + 0.02, -0.28);
    }
    pedalGeo.dispose();
  }

  // Beams, tie-rods & rear axle
  const frontBeam = new THREE.CylinderGeometry(0.015, 0.015, config.frontTrackM - 0.12, 8);
  pushTransformed(steelBucket, frontBeam, 0, floorY + 0.035, frontZ, 0, 0, Math.PI * 0.5);
  frontBeam.dispose();

  const tieGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.42, 6);
  for (const side of [-1, 1]) {
    pushTransformed(steelBucket, tieGeo, side * 0.23, floorY + 0.055, frontZ + 0.04, 0, side * 0.24, Math.PI * 0.5);
  }
  tieGeo.dispose();

  const rearAxle = new THREE.CylinderGeometry(0.023, 0.023, config.rearTrackM - 0.08, 10);
  pushTransformed(steelBucket, rearAxle, 0, -config.cogHeightM + config.rearWheelRadiusM, rearZ, 0, 0, Math.PI * 0.5);
  rearAxle.dispose();

  if (!ghost) {
    const rearDisc = new THREE.CylinderGeometry(0.095, 0.095, 0.012, 16);
    pushTransformed(steelBucket, rearDisc, -0.14, -config.cogHeightM + config.rearWheelRadiusM, rearZ, 0, 0, Math.PI * 0.5);
    rearDisc.dispose();

    const rearCaliper = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.075, 0.065),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.3, metalness: 0.7 })
    );
    rearCaliper.position.set(-0.14, -config.cogHeightM + config.rearWheelRadiusM + 0.06, rearZ + 0.03);
    bodyOrigin.add(rearCaliper);

    const sprocket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 0.015, 14).rotateZ(Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.28, metalness: 0.85 })
    );
    sprocket.position.set(0.14, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
    bodyOrigin.add(sprocket);
  }

  // Aero Nose Cone, Splitter Lip & Nassau Fairing
  const noseGeo = makeExtrudedNoseGeometry();
  pushTransformed(primaryBucket, noseGeo, 0, floorY + 0.03, frontZ + 0.02, 0.08);
  noseGeo.dispose();

  const lipGeo = new THREE.BoxGeometry(0.46, 0.032, 0.16);
  pushTransformed(secondaryBucket, lipGeo, 0, floorY + 0.028, frontZ - 0.38);
  lipGeo.dispose();

  // Detailed Aero Front Splitter Canards + Center Nose Fin + Carbon Side Skirts + Rear Diffuser Strakes
  if (!ghost) {
    const canardGeo = new THREE.BoxGeometry(0.018, 0.088, 0.15);
    for (const side of [-1, 1]) {
      pushTransformed(accentBucket, canardGeo, side * 0.24, floorY + 0.068, frontZ - 0.36, 0.06, side * 0.12);
    }
    canardGeo.dispose();

    const splitterVane = new THREE.BoxGeometry(0.56, 0.016, 0.12);
    pushTransformed(secondaryBucket, splitterVane, 0, floorY + 0.02, frontZ - 0.41);
    splitterVane.dispose();

    const skirtGeo = new THREE.BoxGeometry(0.024, 0.042, 0.76);
    for (const side of [-1, 1]) {
      pushTransformed(secondaryBucket, skirtGeo, side * (config.rearTrackM * 0.45), floorY + 0.022, 0.02);
    }
    skirtGeo.dispose();

    // Multi-strake Rear Aero Diffuser + Louvered Cooling Vents
    const strakeGeo = new THREE.BoxGeometry(0.016, 0.085, 0.22);
    for (const sx of [-0.16, -0.06, 0.06, 0.16]) {
      pushTransformed(secondaryBucket, strakeGeo, sx, floorY + 0.035, rearZ + 0.22, -0.14);
    }
    strakeGeo.dispose();

    const diffuserFloor = new THREE.BoxGeometry(0.42, 0.018, 0.24);
    pushTransformed(secondaryBucket, diffuserFloor, 0, floorY + 0.065, rearZ + 0.22, -0.14);
    diffuserFloor.dispose();

    // Sculpted Roll-Hoop Airbox Snorkel behind driver helmet
    const airbox = new THREE.ConeGeometry(0.095, 0.28, 6);
    pushTransformed(primaryBucket, airbox, 0, floorY + 0.56, 0.28, Math.PI * 0.42);
    airbox.dispose();
  }

  const trimGeo = new THREE.BoxGeometry(0.26, 0.02, 0.16);
  pushTransformed(accentBucket, trimGeo, 0, floorY + 0.132, frontZ - 0.15, 0.08);
  trimGeo.dispose();

  const nassauGeo = new THREE.BoxGeometry(0.24, 0.23, 0.16);
  pushTransformed(primaryBucket, nassauGeo, 0, floorY + 0.21, frontZ + 0.14, -0.38);
  nassauGeo.dispose();

  if (!ghost) {
    const numTex = makeNumberPlateTexture(options?.raceNumber ?? '07', '#f8fafc', '#0f172a');
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({ map: numTex })
    );
    plate.position.set(0, floorY + 0.232, frontZ + 0.055);
    plate.rotation.x = -Math.PI * 0.5 + 0.48;
    bodyOrigin.add(plate);
  }

  // Sculpted Side Pods + Carbon Cooling Intake Vents
  const podWidth = config.style === 'volt-racer' ? 0.19 : 0.175;
  const podGeo = makeSidePodGeometry(podWidth, 0.74);
  const stripeGeo = new THREE.BoxGeometry(podWidth + 0.02, 0.022, 0.5);
  const ventGeo = new THREE.BoxGeometry(0.12, 0.085, 0.04);
  for (const side of [-1, 1]) {
    pushTransformed(primaryBucket, podGeo, side * (config.rearTrackM * 0.36), floorY + 0.02, 0.02);
    pushTransformed(accentBucket, stripeGeo, side * (config.rearTrackM * 0.36), floorY + 0.148, 0.02);
    if (!ghost) {
      pushTransformed(secondaryBucket, ventGeo, side * (config.rearTrackM * 0.36), floorY + 0.09, -0.34);
    }
  }
  podGeo.dispose();
  stripeGeo.dispose();
  ventGeo.dispose();

  if (config.style === 'gt-pod') {
    const fb = new THREE.BoxGeometry(config.frontTrackM + 0.18, 0.085, 0.10);
    pushTransformed(secondaryBucket, fb, 0, floorY + 0.045, frontZ - 0.44);
    fb.dispose();
    const sr = new THREE.BoxGeometry(0.075, 0.085, config.wheelbaseM + 0.56);
    for (const side of [-1, 1]) {
      pushTransformed(secondaryBucket, sr, side * (config.rearTrackM * 0.49), floorY + 0.045, -0.04);
    }
    sr.dispose();
  }

  if (config.style === 'aero-apex' || config.style === 'superkart') {
    const wingBucket = config.style === 'aero-apex' ? secondaryBucket : primaryBucket;
    const wg = new THREE.BoxGeometry(config.rearTrackM * 0.94, 0.028, 0.24);
    pushTransformed(wingBucket, wg, 0, floorY + 0.52, rearZ + 0.24, 0.12);
    wg.dispose();

    const gf = new THREE.BoxGeometry(config.rearTrackM * 0.92, 0.025, 0.02);
    pushTransformed(accentBucket, gf, 0, floorY + 0.535, rearZ + 0.35);
    gf.dispose();

    const ep = new THREE.BoxGeometry(0.022, 0.17, 0.29);
    const st = new THREE.BoxGeometry(0.022, 0.37, 0.065);
    for (const side of [-1, 1]) {
      pushTransformed(accentBucket, ep, side * config.rearTrackM * 0.47, floorY + 0.50, rearZ + 0.24);
      pushTransformed(steelBucket, st, side * 0.18, floorY + 0.34, rearZ + 0.20);
    }
    ep.dispose();
    st.dispose();
  }

  if (config.style === 'volt-racer') {
    const bp = new THREE.BoxGeometry(0.42, 0.22, 0.34);
    pushTransformed(primaryBucket, bp, 0, floorY + 0.15, rearZ + 0.08);
    bp.dispose();
  } else {
    const eb = new THREE.BoxGeometry(0.24, 0.22, 0.26);
    pushTransformed(steelBucket, eb, 0.18, floorY + 0.14, rearZ - 0.05);
    eb.dispose();

    const ch = new THREE.BoxGeometry(0.16, 0.09, 0.16);
    pushTransformed(secondaryBucket, ch, 0.18, floorY + 0.28, rearZ - 0.06);
    ch.dispose();

    if (config.style === 'superkart' || config.style === 'aero-apex') {
      const ex = new THREE.CylinderGeometry(0.032, 0.056, 0.46, 10);
      pushTransformed(steelBucket, ex, 0.22, floorY + 0.25, rearZ + 0.14, Math.PI * 0.45);
      ex.dispose();
      const mf = new THREE.CylinderGeometry(0.036, 0.036, 0.22, 10);
      pushTransformed(secondaryBucket, mf, 0.22, floorY + 0.26, rearZ + 0.30, Math.PI * 0.48);
      mf.dispose();
    }
  }

  // Bucket Seat & Driver Torso + Thighs
  const sb = new THREE.BoxGeometry(0.34, 0.40, 0.06);
  pushTransformed(secondaryBucket, sb, 0, floorY + 0.24, 0.18, -0.32);
  sb.dispose();

  const torsoGeo = new THREE.BoxGeometry(0.28, 0.36, 0.16);
  pushTransformed(suitBucket, torsoGeo, 0, floorY + 0.28, 0.12, -0.25);
  torsoGeo.dispose();

  const thighGeo = new THREE.CylinderGeometry(0.055, 0.048, 0.36, 8);
  for (const side of [-1, 1]) {
    pushTransformed(suitBucket, thighGeo, side * 0.10, floorY + 0.12, -0.14, Math.PI * 0.48);
  }
  thighGeo.dispose();

  // Steering Column
  const colGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.42, 8);
  pushTransformed(steelBucket, colGeo, 0, floorY + 0.25, frontZ + 0.22, -0.82);
  colGeo.dispose();

  // Finalize Merged Static Bodywork Meshes (Only 5 draw calls for entire chassis!)
  finalizeMerged(primaryBucket, primaryMat, bodyOrigin, !ghost);
  finalizeMerged(secondaryBucket, secondaryMat, bodyOrigin, !ghost);
  finalizeMerged(accentBucket, accentMat, bodyOrigin, false);
  finalizeMerged(steelBucket, steelMat, bodyOrigin, false);
  finalizeMerged(suitBucket, suitMat, bodyOrigin, false);

  // Rear Rain / Brake Light + Additive Halo Sprite + Dual Heat/Nitro Exhaust Flame Cones
  let brakeMat: THREE.MeshStandardMaterial | null = null;
  let brakeGlow: THREE.Sprite | null = null;
  let flameMat: THREE.MeshBasicMaterial | null = null;
  let flameGroup: THREE.Group | null = null;
  const exhaustLocalPos = new THREE.Vector3(0, floorY + 0.21, rearZ + 0.38);

  if (!ghost) {
    brakeMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 1.5,
    });
    const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.055, 0.022), brakeMat);
    tailLight.position.set(0, floorY + 0.145, rearZ + 0.285);
    bodyOrigin.add(tailLight);

    brakeGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getGlowSpriteTexture(),
        color: '#ef4444',
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    brakeGlow.scale.set(0.28, 0.28, 1);
    brakeGlow.position.set(0, floorY + 0.145, rearZ + 0.31);
    bodyOrigin.add(brakeGlow);

    // Twin Titanium Exhaust Tips + Dynamic Exhaust/Nitro Flame Cones for Heat Haze Visual Anchor
    const pipeGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.16, 10);
    pipeGeo.rotateX(Math.PI * 0.5);
    for (const px of [-0.09, 0.09]) {
      const tip = new THREE.Mesh(pipeGeo, steelMat);
      tip.position.set(px, floorY + 0.17, rearZ + 0.31);
      bodyOrigin.add(tip);
    }
    pipeGeo.dispose();

    flameMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    flameGroup = new THREE.Group();
    flameGroup.position.set(0, floorY + 0.17, rearZ + 0.39);
    const coneGeo = new THREE.ConeGeometry(0.034, 0.36, 10);
    coneGeo.rotateX(Math.PI * 0.5);
    coneGeo.translate(0, 0, 0.16);
    for (const px of [-0.09, 0.09]) {
      const cone = new THREE.Mesh(coneGeo, flameMat);
      cone.position.set(px, 0, 0);
      flameGroup.add(cone);
    }
    coneGeo.dispose();
    bodyOrigin.add(flameGroup);
  }

  // Driver Helmet Group (hidden in Driver View)
  const driverHeadGroup = new THREE.Group();
  driverHeadGroup.position.set(0, floorY + 0.55, 0.17);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 12), primaryMat);
  helmet.castShadow = !ghost;
  driverHeadGroup.add(helmet);
  const helmetScoop = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.03, 0.15), accentMat);
  helmetScoop.position.set(0, 0.132, 0.01);
  driverHeadGroup.add(helmetScoop);
  const visorMat = new THREE.MeshStandardMaterial({
    color: '#090d16',
    roughness: 0.06,
    metalness: 0.94,
    envMapIntensity: 1.85,
  });
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.076, 0.12),
    visorMat
  );
  visor.position.set(0, 0.01, -0.09);
  driverHeadGroup.add(visor);
  bodyOrigin.add(driverHeadGroup);

  // 4. Merged Billet Steering Wheel, Paddles, Contoured Gloves & MyChron-5S
  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.position.set(0, floorY + 0.39, frontZ + 0.37);
  steeringWheelGroup.rotation.x = -0.38;
  bodyOrigin.add(steeringWheelGroup);

  const wheelDarkMat = new THREE.MeshStandardMaterial({
    color: '#14161b',
    roughness: 0.88,
    metalness: 0.08,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  const wheelGripAccentMat = new THREE.MeshStandardMaterial({
    color: livery.primaryHex,
    roughness: 0.65,
    metalness: 0.12,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });

  const wheelDarkBucket: THREE.BufferGeometry[] = [];
  const wheelAccentBucket: THREE.BufferGeometry[] = [];
  const wheelMetalBucket: THREE.BufferGeometry[] = [];

  const upperArc = new THREE.TorusGeometry(0.142, 0.018, 10, 24, Math.PI * 1.25);
  pushTransformed(wheelDarkBucket, upperArc, 0, 0, 0, 0, 0, -Math.PI * 0.125);
  upperArc.dispose();

  const lowerArc = new THREE.TorusGeometry(0.142, 0.018, 10, 14, Math.PI * 0.75);
  pushTransformed(wheelAccentBucket, lowerArc, 0, 0, 0, 0, 0, Math.PI * 1.125);
  lowerArc.dispose();

  const tapeGeo = new THREE.BoxGeometry(0.018, 0.038, 0.04);
  pushTransformed(wheelAccentBucket, tapeGeo, 0, 0.142, 0);
  tapeGeo.dispose();

  const shGeo = new THREE.BoxGeometry(0.26, 0.036, 0.012);
  pushTransformed(wheelMetalBucket, shGeo, 0, -0.015, 0);
  shGeo.dispose();
  const svGeo = new THREE.BoxGeometry(0.038, 0.14, 0.012);
  pushTransformed(wheelMetalBucket, svGeo, 0, -0.075, 0);
  svGeo.dispose();

  if (!ghost) {
    const boltGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.016, 6);
    for (let b = 0; b < 6; b++) {
      const ang = (b / 6) * Math.PI * 2;
      pushTransformed(wheelMetalBucket, boltGeo, Math.cos(ang) * 0.028, -0.025 + Math.sin(ang) * 0.028, 0.006, Math.PI * 0.5);
    }
    boltGeo.dispose();

    if (config.drivetrainType === 'sequential') {
      const padGeo = new THREE.BoxGeometry(0.024, 0.076, 0.006);
      for (const side of [-1, 1]) {
        pushTransformed(wheelDarkBucket, padGeo, side * 0.095, 0.005, -0.024, 0, 0, side * -0.18);
      }
      padGeo.dispose();
    }
  }

  // Merge gloves + wrapped fingers + cuffs cleanly into steeringWheelGroup buckets
  const thumbGeo = new THREE.BoxGeometry(0.02, 0.034, 0.022);
  const palmGeo = new THREE.BoxGeometry(0.042, 0.072, 0.048);
  const fingerGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.038, 6);
  const knuckleGeo = new THREE.BoxGeometry(0.034, 0.026, 0.01);
  const cuffGeo = new THREE.CylinderGeometry(0.028, 0.03, 0.022, 8);

  const forearmSpecs: Array<{
    mesh: THREE.Mesh;
    elbowBody: THREE.Vector3;
    wristWheelLocal: THREE.Vector3;
  }> = [];

  for (const side of [-1, 1]) {
    const gx = side * 0.142;
    const gy = -0.008;
    const gz = 0.008;
    pushTransformed(wheelDarkBucket, palmGeo, gx, gy, gz);
    pushTransformed(wheelDarkBucket, thumbGeo, gx - side * 0.022, gy + 0.024, gz - 0.006, 0, 0, side * 0.45);
    pushTransformed(wheelMetalBucket, knuckleGeo, gx, gy + 0.004, gz + 0.024);
    pushTransformed(wheelAccentBucket, cuffGeo, gx, gy - 0.042, gz + 0.018, Math.PI * 0.42);
    if (!ghost) {
      for (let f = 0; f < 4; f++) {
        pushTransformed(wheelDarkBucket, fingerGeo, gx - side * 0.014, gy + 0.022 - f * 0.015, gz - 0.018, 0, 0, Math.PI * 0.5);
      }
    }

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 1.0, 8), suitMat);
    bodyOrigin.add(forearm);
    forearmSpecs.push({
      mesh: forearm,
      elbowBody: new THREE.Vector3(side * 0.22, floorY + 0.15, 0.13),
      wristWheelLocal: new THREE.Vector3(side * 0.142, -0.048, 0.028),
    });
  }
  palmGeo.dispose();
  thumbGeo.dispose();
  fingerGeo.dispose();
  knuckleGeo.dispose();
  cuffGeo.dispose();

  finalizeMerged(wheelDarkBucket, wheelDarkMat, steeringWheelGroup, false);
  finalizeMerged(wheelAccentBucket, wheelGripAccentMat, steeringWheelGroup, false);
  finalizeMerged(
    wheelMetalBucket,
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4, metalness: 0.78 }),
    steeringWheelGroup,
    false
  );

  // Raised MyChron-5S Pod + Single InstancedMesh for all 8 Shift LEDs (1 draw call vs 8!)
  const dashCanvas = document.createElement('canvas');
  dashCanvas.width = 256;
  dashCanvas.height = 144;
  const dashCtx = dashCanvas.getContext('2d')!;
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  dashTex.colorSpace = THREE.SRGBColorSpace;
  let ledInst: THREE.InstancedMesh | null = null;
  const ledColorsLit = ['#22c55e', '#22c55e', '#22c55e', '#38bdf8', '#38bdf8', '#38bdf8', '#ef4444', '#ef4444'].map(
    (h) => new THREE.Color(h)
  );
  const ledOffCol = new THREE.Color('#1e293b');

  if (!ghost) {
    const podGroup = new THREE.Group();
    podGroup.position.set(0, 0.056, 0.018);
    steeringWheelGroup.add(podGroup);

    const dashHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.128, 0.088, 0.022),
      new THREE.MeshStandardMaterial({ color: '#090d16', roughness: 0.32, metalness: 0.5 })
    );
    podGroup.add(dashHousing);

    const dashScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.108, 0.062),
      new THREE.MeshBasicMaterial({ map: dashTex })
    );
    dashScreen.position.set(0, -0.004, 0.012);
    podGroup.add(dashScreen);

    ledInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.009, 0.006, 0.006),
      new THREE.MeshBasicMaterial({ color: '#ffffff' }),
      8
    );
    const ld = new THREE.Object3D();
    for (let i = 0; i < 8; i++) {
      ld.position.set(-0.042 + i * 0.012, 0.034, 0.012);
      ld.updateMatrix();
      ledInst.setMatrixAt(i, ld.matrix);
      ledInst.setColorAt(i, ledOffCol);
    }
    podGroup.add(ledInst);
  }

  // 5. Four Wheels
  const halfF = config.frontTrackM * 0.5;
  const halfR = config.rearTrackM * 0.5;
  const wheelLocalOffsets: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(-halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ),
    new THREE.Vector3(halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ),
    new THREE.Vector3(-halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ),
    new THREE.Vector3(halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ),
  ];

  const wheelPivotFL = new THREE.Group();
  wheelPivotFL.position.copy(wheelLocalOffsets[0]);
  bodyOrigin.add(wheelPivotFL);
  const wheelMeshFL = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes, ghost);
  wheelPivotFL.add(wheelMeshFL);

  const wheelPivotFR = new THREE.Group();
  wheelPivotFR.position.copy(wheelLocalOffsets[1]);
  bodyOrigin.add(wheelPivotFR);
  const wheelMeshFR = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes, ghost);
  wheelPivotFR.add(wheelMeshFR);

  // Sculpted Front Aero Wheel Fender Cowls (turning with FL/FR steering pivots)
  if (!ghost) {
    const fenderGeo = new THREE.CylinderGeometry(
      config.frontWheelRadiusM + 0.028,
      config.frontWheelRadiusM + 0.028,
      config.frontWheelWidthM + 0.025,
      14,
      1,
      false,
      -Math.PI * 0.22,
      Math.PI * 0.62
    );
    fenderGeo.rotateZ(Math.PI * 0.5);
    for (const pivot of [wheelPivotFL, wheelPivotFR]) {
      const cowl = new THREE.Mesh(fenderGeo, secondaryMat);
      cowl.castShadow = true;
      pivot.add(cowl);
    }
    fenderGeo.dispose();
  }

  const wheelMeshRL = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost);
  wheelMeshRL.position.copy(wheelLocalOffsets[2]);
  bodyOrigin.add(wheelMeshRL);

  const wheelMeshRR = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost);
  wheelMeshRR.position.copy(wheelLocalOffsets[3]);
  bodyOrigin.add(wheelMeshRR);

  let lastDashDrawMs = 0;
  let lastDashKey = '';
  let lastLitCount = -1;
  const upVec = new THREE.Vector3(0, 1, 0);
  const wristTmp = new THREE.Vector3();
  const dirTmp = new THREE.Vector3();

  let nameplateSprite: THREE.Sprite | null = null;
  let lastPlateKey = '';

  return {
    root,
    steeringWheelGroup,
    wheelPivotFL,
    wheelPivotFR,
    wheelMeshFL,
    wheelMeshFR,
    wheelMeshRL,
    wheelMeshRR,
    driverHeadGroup,
    wheelLocalOffsets,
    exhaustLocalPos,
    setDynamicEnvMap(env: THREE.Texture | null) {
      if (ghost) return;
      if (primaryMat instanceof THREE.MeshPhysicalMaterial || primaryMat instanceof THREE.MeshStandardMaterial) {
        if (primaryMat.envMap !== env) {
          primaryMat.envMap = env;
          primaryMat.needsUpdate = true;
        }
      }
      if (accentMat instanceof THREE.MeshPhysicalMaterial || accentMat instanceof THREE.MeshStandardMaterial) {
        if (accentMat.envMap !== env) {
          accentMat.envMap = env;
          accentMat.needsUpdate = true;
        }
      }
      if (steelMat.envMap !== env) {
        steelMat.envMap = env;
        steelMat.needsUpdate = true;
      }
      if (visorMat.envMap !== env) {
        visorMat.envMap = env;
        visorMat.needsUpdate = true;
      }
    },
    bindCsm(csm: CSM | null) {
      if (!csm || ghost) return;
      setupCsmMaterialSafe(csm, primaryMat);
      setupCsmMaterialSafe(csm, secondaryMat);
      setupCsmMaterialSafe(csm, accentMat);
      setupCsmMaterialSafe(csm, steelMat);
      setupCsmMaterialSafe(csm, suitMat);
    },
    setHeadVisible(visible: boolean) {
      driverHeadGroup.visible = visible;
    },
    setNameplate(name: string, accentHex = '#38bdf8') {
      const clean = name.trim().slice(0, 18);
      if (!clean) return;
      const key = `${clean}|${accentHex}`;
      if (key === lastPlateKey && nameplateSprite) return;
      lastPlateKey = key;

      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 64);

      ctx.fillStyle = 'rgba(8, 13, 24, 0.86)';
      ctx.beginPath();
      ctx.roundRect(12, 10, 232, 44, 22);
      ctx.fill();

      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(clean, 128, 33, 210);

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      if (!nameplateSprite) {
        const mat = new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          depthTest: true,
        });
        nameplateSprite = new THREE.Sprite(mat);
        nameplateSprite.position.set(0, 0.92, -0.05);
        nameplateSprite.scale.set(1.45, 0.36, 1);
        nameplateSprite.renderOrder = 6;
        root.add(nameplateSprite);
      } else {
        const old = nameplateSprite.material.map;
        nameplateSprite.material.map = tex;
        nameplateSprite.material.needsUpdate = true;
        old?.dispose();
      }
    },
    updateFromTelemetry(tel: KartTelemetry, cfg: KartConfig, dash?: DashDisplayData) {
      steeringWheelGroup.rotation.z = -((tel.steerAngleDeg * Math.PI) / 180) * 1.35;
      steeringWheelGroup.updateMatrix();
      for (const spec of forearmSpecs) {
        wristTmp.copy(spec.wristWheelLocal).applyMatrix4(steeringWheelGroup.matrix);
        dirTmp.subVectors(wristTmp, spec.elbowBody);
        const len = Math.max(0.08, dirTmp.length());
        spec.mesh.position.copy(spec.elbowBody).addScaledVector(dirTmp, 0.5);
        spec.mesh.scale.set(1, len, 1);
        spec.mesh.quaternion.setFromUnitVectors(upVec, dirTmp.divideScalar(len));
      }

      const [fl, fr, rl, rr] = tel.wheels;
      wheelPivotFL.rotation.y = -fl.steerAngleRad;
      wheelPivotFR.rotation.y = -fr.steerAngleRad;

      wheelMeshFL.rotation.x = -fl.spinAngleRad;
      wheelMeshFR.rotation.x = -fr.spinAngleRad;
      wheelMeshRL.rotation.x = -rl.spinAngleRad;
      wheelMeshRR.rotation.x = -rr.spinAngleRad;

      const baseFY = -cfg.cogHeightM + cfg.frontWheelRadiusM;
      const baseRY = -cfg.cogHeightM + cfg.rearWheelRadiusM;
      wheelPivotFL.position.y = baseFY + (fl.contact ? fl.suspensionCompressionM - 0.008 : -0.015);
      wheelPivotFR.position.y = baseFY + (fr.contact ? fr.suspensionCompressionM - 0.008 : -0.015);
      wheelMeshRL.position.y = baseRY + (rl.normalLoadN > 15 ? rl.suspensionCompressionM - 0.008 : 0.018);
      wheelMeshRR.position.y = baseRY + (rr.normalLoadN > 15 ? rr.suspensionCompressionM - 0.008 : 0.018);

      if (brakeMat && brakeGlow) {
        const braking = tel.lonG < -0.25;
        brakeMat.emissiveIntensity = braking ? 3.2 : 1.1;
        brakeGlow.material.opacity = braking ? 0.78 : 0.32;
      }

      if (flameMat && flameGroup) {
        if (tel.nitroActive) {
          flameGroup.visible = true;
          flameMat.color.set(Math.random() > 0.35 ? '#38bdf8' : '#fb923c');
          flameMat.opacity = 0.78 + Math.random() * 0.2;
          flameGroup.scale.set(1.0 + Math.random() * 0.25, 1.0 + Math.random() * 0.25, 1.1 + Math.random() * 0.65);
        } else if (tel.rpm > cfg.redlineRpm * 0.86 && tel.lonG > 0.1) {
          flameGroup.visible = true;
          flameMat.color.set('#f97316');
          flameMat.opacity = 0.32 + Math.random() * 0.25;
          flameGroup.scale.set(0.55, 0.55, 0.4 + Math.random() * 0.35);
        } else {
          flameGroup.visible = false;
        }
      }

      const rpmFrac = THREE.MathUtils.clamp(tel.rpm / Math.max(1, cfg.redlineRpm), 0, 1.05);
      if (ledInst) {
        const litCount = Math.floor(rpmFrac * 8.5);
        if (litCount !== lastLitCount) {
          lastLitCount = litCount;
          for (let i = 0; i < 8; i++) {
            ledInst.setColorAt(i, i < litCount ? ledColorsLit[i]! : ledOffCol);
          }
          if (ledInst.instanceColor) ledInst.instanceColor.needsUpdate = true;
        }
      }

      const now = performance.now();
      if (!ghost && now - lastDashDrawMs >= 75) {
        const spdInt = Math.round(tel.speedKmh);
        const rpmRound = Math.round(tel.rpm / 50) * 50;
        const nextKey = `${spdInt}|${tel.gear}|${rpmRound}|${dash?.lapText ?? ''}|${dash?.deltaText ?? ''}`;
        if (nextKey !== lastDashKey) {
          lastDashDrawMs = now;
          lastDashKey = nextKey;

          dashCtx.fillStyle = '#091220';
          dashCtx.fillRect(0, 0, 256, 144);

          dashCtx.fillStyle = '#f8fafc';
          dashCtx.font = 'bold 58px monospace';
          dashCtx.textAlign = 'left';
          dashCtx.fillText(spdInt.toString().padStart(3, ' '), 12, 62);

          dashCtx.fillStyle = '#38bdf8';
          dashCtx.font = 'bold 46px monospace';
          dashCtx.textAlign = 'right';
          const gearStr = cfg.drivetrainType === 'sequential' ? `G${tel.gear}` : 'DD';
          dashCtx.fillText(gearStr, 242, 60);

          dashCtx.fillStyle = '#1e293b';
          dashCtx.fillRect(14, 72, 228, 8);
          dashCtx.fillStyle = rpmFrac > 0.88 ? '#ef4444' : rpmFrac > 0.72 ? '#facc15' : '#22c55e';
          dashCtx.fillRect(14, 72, Math.round(228 * Math.min(1, rpmFrac)), 8);

          dashCtx.fillStyle = '#94a3b8';
          dashCtx.font = 'bold 19px monospace';
          dashCtx.textAlign = 'left';
          dashCtx.fillText(`${Math.round(tel.rpm)} RPM`, 14, 102);

          if (dash) {
            dashCtx.fillStyle = '#e2e8f0';
            dashCtx.fillText(dash.lapText, 14, 132);
            dashCtx.fillStyle = dash.deltaPositive ? '#f87171' : '#4ade80';
            dashCtx.textAlign = 'right';
            dashCtx.fillText(dash.deltaText, 242, 132);
          }
          dashTex.needsUpdate = true;
        }
      }
    },
  };
}
