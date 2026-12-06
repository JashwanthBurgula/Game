import * as THREE from 'three';
import type { KartConfig, KartTelemetry } from '@apex/shared';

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
  updateFromTelemetry(tel: KartTelemetry, config: KartConfig, dash?: DashDisplayData): void;
  setHeadVisible(visible: boolean): void;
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
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.44)');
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
  // Subtle rubber marbling + contact patch band
  ctx.fillStyle = '#1e222b';
  ctx.fillRect(14, 0, 100, 64);
  for (let y = 0; y < 64; y += 8) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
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

let cachedNoseGeo: THREE.ExtrudeGeometry | null = null;
function getExtrudedNoseGeometry(): THREE.ExtrudeGeometry {
  if (cachedNoseGeo) return cachedNoseGeo;
  const shape = new THREE.Shape();
  shape.moveTo(-0.24, 0);
  shape.lineTo(0.24, 0);
  shape.lineTo(0.20, 0.34);
  shape.quadraticCurveTo(0, 0.47, -0.20, 0.34);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.028,
    bevelSegments: 3,
  });
  geo.rotateX(-Math.PI * 0.5);
  cachedNoseGeo = geo;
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
    bevelThickness: 0.024,
    bevelSize: 0.022,
    bevelSegments: 3,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeTire(
  radius: number,
  width: number,
  hasBrakeDisc: boolean,
  ghost: boolean,
  caliperHex: string
): THREE.Group {
  const grp = new THREE.Group();

  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#171a20',
    map: ghost ? null : getTireTreadTexture(),
    roughness: 0.46,
    metalness: 0.06,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.22,
    metalness: 0.88,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI * 0.5);
  const tire = new THREE.Mesh(tireGeo, rubberMat);
  tire.castShadow = !ghost;
  tire.receiveShadow = !ghost;
  grp.add(tire);

  const shoulderMat = new THREE.MeshStandardMaterial({
    color: '#20242c',
    roughness: 0.54,
    metalness: 0.08,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  for (const s of [-1, 1]) {
    const ringGeo = new THREE.TorusGeometry(radius * 0.78, radius * 0.12, 6, 20);
    ringGeo.rotateY(Math.PI * 0.5);
    const ring = new THREE.Mesh(ringGeo, shoulderMat);
    ring.position.x = s * (width * 0.36);
    grp.add(ring);
  }

  // Yellow racing slick sidewall stripe + recessed deep-dish billet rim + spindle hub nut
  if (!ghost) {
    const yellowBandMat = new THREE.MeshBasicMaterial({ color: '#facc15' });
    const innerLipMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.35,
      metalness: 0.8,
    });
    for (const s of [-1, 1]) {
      const bandGeo = new THREE.RingGeometry(radius * 0.62, radius * 0.675, 24);
      bandGeo.rotateY(s * Math.PI * 0.5);
      const band = new THREE.Mesh(bandGeo, yellowBandMat);
      band.position.x = s * (width * 0.506);
      grp.add(band);

      const dishGeo = new THREE.RingGeometry(radius * 0.32, radius * 0.54, 20);
      dishGeo.rotateY(s * Math.PI * 0.5);
      const dish = new THREE.Mesh(dishGeo, innerLipMat);
      dish.position.x = s * (width * 0.48);
      grp.add(dish);
    }

    const hubCap = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, width + 0.022, 12).rotateZ(Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.25, metalness: 0.9 })
    );
    grp.add(hubCap);
  }

  const rimGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.008, 18);
  rimGeo.rotateZ(Math.PI * 0.5);
  grp.add(new THREE.Mesh(rimGeo, rimMat));

  const spokeMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.28,
    metalness: 0.85,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  for (let s = 0; s < 5; s++) {
    const spokeGeo = new THREE.BoxGeometry(width + 0.012, radius * 0.88, 0.015);
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (s * Math.PI) / 5;
    grp.add(spoke);
  }

  if (hasBrakeDisc && !ghost) {
    const discGeo = new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, 0.012, 18);
    discGeo.rotateZ(Math.PI * 0.5);
    const discMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.2, metalness: 0.95 });
    grp.add(new THREE.Mesh(discGeo, discMat));

    const caliper = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, radius * 0.34, radius * 0.24),
      new THREE.MeshStandardMaterial({ color: caliperHex, roughness: 0.3, metalness: 0.7 })
    );
    caliper.position.set(0, radius * 0.48, radius * 0.22);
    grp.add(caliper);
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

  const primaryMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.35 })
    : new THREE.MeshPhysicalMaterial({
        color: livery.primaryHex,
        roughness: 0.18,
        metalness: 0.3,
        clearcoat: 0.92,
        clearcoatRoughness: 0.08,
      });

  const secondaryMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#0284c7', transparent: true, opacity: 0.3 })
    : new THREE.MeshStandardMaterial({
        color: livery.secondaryHex,
        map: getCarbonTexture(),
        roughness: 0.36,
        metalness: 0.38,
      });

  const accentMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.4 })
    : new THREE.MeshPhysicalMaterial({
        color: livery.accentHex,
        roughness: 0.22,
        metalness: 0.42,
        clearcoat: 0.72,
      });

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.16,
    metalness: 0.94,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const chromeFrameMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    roughness: 0.24,
    metalness: 0.88,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const seatMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.65,
    metalness: 0.15,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const bodyOrigin = new THREE.Group();
  root.add(bodyOrigin);

  const floorY = -config.cogHeightM + 0.095;
  const frontZ = -config.cogRearBias * config.wheelbaseM;
  const rearZ = (1 - config.cogRearBias) * config.wheelbaseM;

  // Ground radial contact AO shadow decal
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

  // 1. Carbon Floorpan & Chromoly Tubular Spaceframe Chassis
  const floorTray = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.024, config.wheelbaseM + 0.38),
    secondaryMat
  );
  floorTray.position.set(0, floorY, -0.05);
  floorTray.castShadow = !ghost;
  floorTray.receiveShadow = !ghost;
  bodyOrigin.add(floorTray);

  for (const sx of [-0.215, 0.215]) {
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, config.wheelbaseM + 0.44, 10),
      chromeFrameMat
    );
    rail.rotation.x = Math.PI * 0.5;
    rail.position.set(sx, floorY + 0.026, -0.04);
    rail.castShadow = !ghost;
    bodyOrigin.add(rail);
  }

  // Steering column A-frame support hoop & front tubular nerf rails
  if (!ghost) {
    for (const sx of [-1, 1]) {
      const hoopStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.38, 8), steelMat);
      hoopStrut.position.set(sx * 0.11, floorY + 0.19, frontZ + 0.25);
      hoopStrut.rotation.z = sx * 0.34;
      hoopStrut.rotation.x = -0.35;
      bodyOrigin.add(hoopStrut);
    }

    // Translucent racing fuel tank mounted below steering column between ankles
    const fuelTank = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.14, 0.18),
      new THREE.MeshPhysicalMaterial({
        color: '#f59e0b',
        roughness: 0.25,
        transmission: 0.25,
        transparent: true,
        opacity: 0.88,
      })
    );
    fuelTank.position.set(0, floorY + 0.085, frontZ + 0.24);
    bodyOrigin.add(fuelTank);

    const fuelCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 10), seatMat);
    fuelCap.position.set(0, floorY + 0.16, frontZ + 0.24);
    bodyOrigin.add(fuelCap);

    // CNC billet footwell pedals, linkage rods & red brake master cylinder
    const masterCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.095, 10),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.28, metalness: 0.65 })
    );
    masterCyl.rotation.x = Math.PI * 0.5;
    masterCyl.position.set(0.045, floorY + 0.052, frontZ + 0.13);
    bodyOrigin.add(masterCyl);

    for (const px of [-0.145, 0.145]) {
      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.105, 0.015), steelMat);
      pedal.position.set(px, floorY + 0.08, frontZ + 0.02);
      pedal.rotation.x = -0.28;
      bodyOrigin.add(pedal);
    }
  }

  // Front axle beam & angled tie-rods
  const frontBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, config.frontTrackM - 0.12, 10),
    steelMat
  );
  frontBeam.rotation.z = Math.PI * 0.5;
  frontBeam.position.set(0, floorY + 0.035, frontZ);
  bodyOrigin.add(frontBeam);

  for (const side of [-1, 1]) {
    const tieRod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 6), steelMat);
    tieRod.rotation.z = Math.PI * 0.5;
    tieRod.rotation.y = side * 0.24;
    tieRod.position.set(side * 0.23, floorY + 0.055, frontZ + 0.04);
    bodyOrigin.add(tieRod);
  }

  const rearAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.023, 0.023, config.rearTrackM - 0.08, 12),
    steelMat
  );
  rearAxle.rotation.z = Math.PI * 0.5;
  rearAxle.position.set(0, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
  bodyOrigin.add(rearAxle);

  // Rear axle vented disc & caliper + anodized sprocket guard
  if (!ghost) {
    const rearDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.012, 18).rotateZ(Math.PI * 0.5),
      steelMat
    );
    rearDisc.position.set(-0.14, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
    bodyOrigin.add(rearDisc);

    const rearCaliper = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.075, 0.065),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.3, metalness: 0.7 })
    );
    rearCaliper.position.set(-0.14, -config.cogHeightM + config.rearWheelRadiusM + 0.06, rearZ + 0.03);
    bodyOrigin.add(rearCaliper);

    const sprocket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 0.015, 16).rotateZ(Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.28, metalness: 0.85 })
    );
    sprocket.position.set(0.14, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
    bodyOrigin.add(sprocket);
  }

  // 2. CIK-FIA Beveled Aero Nose Cone, Carbon Splitter Lip & Nassau Fairing
  const noseCone = new THREE.Mesh(getExtrudedNoseGeometry(), primaryMat);
  noseCone.position.set(0, floorY + 0.03, frontZ + 0.02);
  noseCone.rotation.x = 0.08;
  noseCone.castShadow = !ghost;
  noseCone.receiveShadow = !ghost;
  bodyOrigin.add(noseCone);

  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.038, 0.14), secondaryMat);
  frontLip.position.set(0, floorY + 0.032, frontZ - 0.37);
  frontLip.castShadow = !ghost;
  bodyOrigin.add(frontLip);

  const noseTrim = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.16), accentMat);
  noseTrim.position.set(0, floorY + 0.132, frontZ - 0.15);
  noseTrim.rotation.x = 0.08;
  bodyOrigin.add(noseTrim);

  const nassau = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.23, 0.16), primaryMat);
  nassau.position.set(0, floorY + 0.21, frontZ + 0.14);
  nassau.rotation.x = -0.38;
  nassau.castShadow = !ghost;
  bodyOrigin.add(nassau);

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

  // Sculpted Side Pods + Carbon Cooling Intake Louvers
  const podWidth = config.style === 'volt-racer' ? 0.19 : 0.175;
  const podGeo = makeSidePodGeometry(podWidth, 0.74);
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(podGeo, primaryMat);
    pod.position.set(side * (config.rearTrackM * 0.36), floorY + 0.02, 0.02);
    pod.castShadow = !ghost;
    pod.receiveShadow = !ghost;
    bodyOrigin.add(pod);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(podWidth + 0.02, 0.022, 0.5), accentMat);
    stripe.position.set(side * (config.rearTrackM * 0.36), floorY + 0.148, 0.02);
    bodyOrigin.add(stripe);

    if (!ghost) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.085, 0.04), secondaryMat);
      vent.position.set(side * (config.rearTrackM * 0.36), floorY + 0.09, -0.34);
      bodyOrigin.add(vent);
    }
  }

  // GT-Pod wrap-around bumper
  if (config.style === 'gt-pod') {
    const frontBumper = new THREE.Mesh(
      new THREE.BoxGeometry(config.frontTrackM + 0.18, 0.085, 0.10),
      secondaryMat
    );
    frontBumper.position.set(0, floorY + 0.045, frontZ - 0.44);
    frontBumper.castShadow = !ghost;
    bodyOrigin.add(frontBumper);

    for (const side of [-1, 1]) {
      const sideRail = new THREE.Mesh(
        new THREE.BoxGeometry(0.075, 0.085, config.wheelbaseM + 0.56),
        secondaryMat
      );
      sideRail.position.set(side * (config.rearTrackM * 0.49), floorY + 0.045, -0.04);
      sideRail.castShadow = !ghost;
      bodyOrigin.add(sideRail);
    }
  }

  // Aero-Apex / Superkart Dual-Plane Rear Wing
  if (config.style === 'aero-apex' || config.style === 'superkart') {
    const wingMat = config.style === 'aero-apex' ? secondaryMat : primaryMat;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(config.rearTrackM * 0.94, 0.028, 0.24), wingMat);
    wing.position.set(0, floorY + 0.52, rearZ + 0.24);
    wing.rotation.x = 0.12;
    wing.castShadow = !ghost;
    bodyOrigin.add(wing);

    const gurneyFlap = new THREE.Mesh(new THREE.BoxGeometry(config.rearTrackM * 0.92, 0.025, 0.02), accentMat);
    gurneyFlap.position.set(0, floorY + 0.535, rearZ + 0.35);
    bodyOrigin.add(gurneyFlap);

    for (const side of [-1, 1]) {
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.17, 0.29), accentMat);
      endplate.position.set(side * config.rearTrackM * 0.47, floorY + 0.50, rearZ + 0.24);
      bodyOrigin.add(endplate);

      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.37, 0.065), steelMat);
      strut.position.set(side * 0.18, floorY + 0.34, rearZ + 0.20);
      bodyOrigin.add(strut);
    }
  }

  // Rear FIA Rain / Brake LED + Additive Halo Sprite
  let brakeMat: THREE.MeshStandardMaterial | null = null;
  let brakeGlow: THREE.Sprite | null = null;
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
  }

  // Powertrain unit
  if (config.style === 'volt-racer') {
    const batPack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.34), primaryMat);
    batPack.position.set(0, floorY + 0.15, rearZ + 0.08);
    batPack.castShadow = !ghost;
    bodyOrigin.add(batPack);

    const busbar = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.04, 0.08),
      new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.25, metalness: 0.9 })
    );
    busbar.position.set(0, floorY + 0.27, rearZ + 0.08);
    bodyOrigin.add(busbar);
  } else {
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.26), steelMat);
    engineBlock.position.set(0.18, floorY + 0.14, rearZ - 0.05);
    engineBlock.castShadow = !ghost;
    bodyOrigin.add(engineBlock);

    const cylHead = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.16), secondaryMat);
    cylHead.position.set(0.18, floorY + 0.28, rearZ - 0.06);
    bodyOrigin.add(cylHead);

    if (config.style === 'superkart' || config.style === 'aero-apex') {
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.056, 0.46, 12), steelMat);
      exhaust.rotation.x = Math.PI * 0.45;
      exhaust.position.set(0.22, floorY + 0.25, rearZ + 0.14);
      bodyOrigin.add(exhaust);

      const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.22, 12), secondaryMat);
      muffler.rotation.x = Math.PI * 0.48;
      muffler.position.set(0.22, floorY + 0.26, rearZ + 0.30);
      bodyOrigin.add(muffler);
    }
  }

  // 3. Bucket Seat & Driver Torso + Helmet (for AI / Chase / Orbit views)
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.40, 0.06), seatMat);
  seatBack.position.set(0, floorY + 0.24, 0.18);
  seatBack.rotation.x = -0.32;
  seatBack.castShadow = !ghost;
  bodyOrigin.add(seatBack);

  const suitMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.72,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.16), suitMat);
  torso.position.set(0, floorY + 0.28, 0.12);
  torso.rotation.x = -0.25;
  torso.castShadow = !ghost;
  bodyOrigin.add(torso);

  for (const side of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.36, 10), suitMat);
    thigh.rotation.x = Math.PI * 0.48;
    thigh.position.set(side * 0.10, floorY + 0.12, -0.14);
    bodyOrigin.add(thigh);
  }

  const driverHeadGroup = new THREE.Group();
  driverHeadGroup.position.set(0, floorY + 0.55, 0.17);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 18, 14), primaryMat);
  helmet.castShadow = !ghost;
  driverHeadGroup.add(helmet);
  const chinSpoiler = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.11), secondaryMat);
  chinSpoiler.position.set(0, -0.065, -0.075);
  driverHeadGroup.add(chinSpoiler);
  const helmetScoop = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.03, 0.15), accentMat);
  helmetScoop.position.set(0, 0.132, 0.01);
  driverHeadGroup.add(helmetScoop);
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.076, 0.12),
    new THREE.MeshPhysicalMaterial({ color: '#090d16', roughness: 0.05, metalness: 0.92, clearcoat: 1 })
  );
  visor.position.set(0, 0.01, -0.09);
  driverHeadGroup.add(visor);
  bodyOrigin.add(driverHeadGroup);

  // 4. KartKraft Billet Steering Column, Suede Two-Tone Wheel, Carbon Paddles & MyChron-5S
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.42, 10), steelMat);
  column.position.set(0, floorY + 0.25, frontZ + 0.22);
  column.rotation.x = -0.82;
  bodyOrigin.add(column);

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

  const upperArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.142, 0.018, 10, 26, Math.PI * 1.25),
    wheelDarkMat
  );
  upperArc.rotation.z = -Math.PI * 0.125;
  steeringWheelGroup.add(upperArc);

  const lowerArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.142, 0.018, 10, 16, Math.PI * 0.75),
    wheelGripAccentMat
  );
  lowerArc.rotation.z = Math.PI * 1.125;
  steeringWheelGroup.add(lowerArc);

  const topTape = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.038, 0.04), accentMat);
  topTape.position.set(0, 0.142, 0);
  steeringWheelGroup.add(topTape);

  const spokeMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.32, metalness: 0.85 });
  const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.036, 0.012), spokeMat);
  spokeH.position.set(0, -0.015, 0);
  steeringWheelGroup.add(spokeH);

  const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.14, 0.012), spokeMat);
  spokeV.position.set(0, -0.075, 0);
  steeringWheelGroup.add(spokeV);

  if (!ghost) {
    // 6 silver hex hub bolts
    for (let b = 0; b < 6; b++) {
      const ang = (b / 6) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.016, 6), steelMat);
      bolt.rotation.x = Math.PI * 0.5;
      bolt.position.set(Math.cos(ang) * 0.028, -0.025 + Math.sin(ang) * 0.028, 0.006);
      steeringWheelGroup.add(bolt);
    }

    // Forged carbon magnetic sequential paddle shifters behind wheel spokes
    if (config.drivetrainType === 'sequential') {
      for (const side of [-1, 1]) {
        const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.076, 0.006), secondaryMat);
        paddle.position.set(side * 0.095, 0.005, -0.024);
        paddle.rotation.z = side * -0.18;
        steeringWheelGroup.add(paddle);
      }
    }
  }

  // Raised MyChron-5S Telemetry Pod with 8 3D Glowing Shift LEDs
  const dashCanvas = document.createElement('canvas');
  dashCanvas.width = 256;
  dashCanvas.height = 144;
  const dashCtx = dashCanvas.getContext('2d')!;
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  dashTex.colorSpace = THREE.SRGBColorSpace;
  const shiftLedMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseColor: string }> = [];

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

    for (let i = 0; i < 8; i++) {
      const baseColor = i < 3 ? '#22c55e' : i < 6 ? '#38bdf8' : '#ef4444';
      const ledMat = new THREE.MeshBasicMaterial({ color: '#1e293b' });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.006, 0.006), ledMat);
      led.position.set(-0.042 + i * 0.012, 0.034, 0.012);
      podGroup.add(led);
      shiftLedMeshes.push({ mesh: led, mat: ledMat, baseColor });
    }
  }

  // Ergonomic Gloved Hands + Wrapped Fingers + Dynamic Shoulder-to-Wrist Articulated Sleeves
  const gloveBodyMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.72,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });
  const gloveTrimMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.75,
    metalness: 0.1,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const forearmSpecs: Array<{
    mesh: THREE.Mesh;
    elbowBody: THREE.Vector3;
    wristWheelLocal: THREE.Vector3;
  }> = [];

  for (const side of [-1, 1]) {
    const gloveGrp = new THREE.Group();
    gloveGrp.position.set(side * 0.142, -0.008, 0.008);
    steeringWheelGroup.add(gloveGrp);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.072, 0.048), gloveBodyMat);
    gloveGrp.add(palm);

    // 4 contoured wrapped fingers gripping rim
    if (!ghost) {
      for (let f = 0; f < 4; f++) {
        const finger = new THREE.Mesh(
          new THREE.CylinderGeometry(0.007, 0.007, 0.038, 6).rotateZ(Math.PI * 0.5),
          gloveBodyMat
        );
        finger.position.set(-side * 0.014, 0.022 - f * 0.015, -0.018);
        gloveGrp.add(finger);
      }
    }

    const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.026, 0.01), gloveTrimMat);
    knuckle.position.set(0, 0.004, 0.024);
    gloveGrp.add(knuckle);

    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.034, 0.022), gloveBodyMat);
    thumb.position.set(-side * 0.022, 0.024, -0.006);
    thumb.rotation.z = side * 0.45;
    gloveGrp.add(thumb);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.022, 10), wheelGripAccentMat);
    cuff.rotation.x = Math.PI * 0.42;
    cuff.position.set(0, -0.042, 0.018);
    gloveGrp.add(cuff);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 1.0, 10), suitMat);
    forearm.castShadow = !ghost;
    bodyOrigin.add(forearm);
    forearmSpecs.push({
      mesh: forearm,
      elbowBody: new THREE.Vector3(side * 0.22, floorY + 0.15, 0.13),
      wristWheelLocal: new THREE.Vector3(side * 0.142, -0.048, 0.028),
    });
  }

  // 5. Four Wheels + Calipers
  const halfF = config.frontTrackM * 0.5;
  const halfR = config.rearTrackM * 0.5;
  const caliperHex = livery.accentHex === '#f8fafc' ? '#dc2626' : '#dc2626';

  const wheelLocalOffsets: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(-halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ),
    new THREE.Vector3(halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ),
    new THREE.Vector3(-halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ),
    new THREE.Vector3(halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ),
  ];

  const wheelPivotFL = new THREE.Group();
  wheelPivotFL.position.copy(wheelLocalOffsets[0]);
  bodyOrigin.add(wheelPivotFL);
  const wheelMeshFL = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes, ghost, caliperHex);
  wheelPivotFL.add(wheelMeshFL);

  const wheelPivotFR = new THREE.Group();
  wheelPivotFR.position.copy(wheelLocalOffsets[1]);
  bodyOrigin.add(wheelPivotFR);
  const wheelMeshFR = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes, ghost, caliperHex);
  wheelPivotFR.add(wheelMeshFR);

  const wheelMeshRL = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost, caliperHex);
  wheelMeshRL.position.copy(wheelLocalOffsets[2]);
  bodyOrigin.add(wheelMeshRL);

  const wheelMeshRR = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost, caliperHex);
  wheelMeshRR.position.copy(wheelLocalOffsets[3]);
  bodyOrigin.add(wheelMeshRR);

  let lastDashDrawMs = 0;
  let lastDashKey = '';
  const upVec = new THREE.Vector3(0, 1, 0);
  const wristTmp = new THREE.Vector3();
  const dirTmp = new THREE.Vector3();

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
    setHeadVisible(visible: boolean) {
      driverHeadGroup.visible = visible;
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

      // Dynamic brake light brightness when braking
      if (brakeMat && brakeGlow) {
        const braking = tel.lonG < -0.25;
        brakeMat.emissiveIntensity = braking ? 3.2 : 1.1;
        brakeGlow.material.opacity = braking ? 0.78 : 0.32;
      }

      const rpmFrac = THREE.MathUtils.clamp(tel.rpm / Math.max(1, cfg.redlineRpm), 0, 1.05);
      for (let i = 0; i < shiftLedMeshes.length; i++) {
        const item = shiftLedMeshes[i]!;
        const lit = rpmFrac >= (i + 1) / (shiftLedMeshes.length + 0.5);
        item.mat.color.set(lit ? item.baseColor : '#1e293b');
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

          // Live RPM progress bar on screen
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
