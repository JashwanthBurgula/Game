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
  ctx.fillStyle = '#11151d';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = (x + y) % 16 === 0 ? '#1e2430' : '#0b0e14';
      ctx.fillRect(x, y, 7, 4);
      ctx.fillStyle = (x + y) % 16 === 0 ? '#151a24' : '#252c3b';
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

function makeExtrudedNoseGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.21, 0);
  shape.lineTo(0.21, 0);
  shape.lineTo(0.16, 0.34);
  shape.quadraticCurveTo(0, 0.43, -0.16, 0.34);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 3,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeSidePodGeometry(width: number, length: number): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const hl = length * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hl + 0.06);
  shape.quadraticCurveTo(-hw, -hl, 0, -hl);
  shape.quadraticCurveTo(hw, -hl, hw, -hl + 0.06);
  shape.lineTo(hw, hl - 0.06);
  shape.quadraticCurveTo(hw, hl, 0, hl);
  shape.quadraticCurveTo(-hw, hl, -hw, hl - 0.06);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.02,
    bevelSegments: 3,
  });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeTire(radius: number, width: number, hasBrakeDisc: boolean, ghost: boolean): THREE.Group {
  const grp = new THREE.Group();

  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#16181d',
    roughness: 0.65,
    metalness: 0.06,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.2,
    metalness: 0.9,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });

  // Main tire tread cylinder oriented along X
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 28);
  tireGeo.rotateZ(Math.PI * 0.5);
  const tire = new THREE.Mesh(tireGeo, rubberMat);
  tire.castShadow = !ghost;
  tire.receiveShadow = !ghost;
  grp.add(tire);

  // Rounded tire shoulder rings
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: '#20242c',
    roughness: 0.55,
    metalness: 0.08,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  for (const s of [-1, 1]) {
    const ringGeo = new THREE.TorusGeometry(radius * 0.78, radius * 0.12, 8, 22);
    ringGeo.rotateY(Math.PI * 0.5);
    const ring = new THREE.Mesh(ringGeo, shoulderMat);
    ring.position.x = s * (width * 0.36);
    grp.add(ring);
  }

  // Alloy wheel rim + 5-spoke center
  const rimGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.008, 20);
  rimGeo.rotateZ(Math.PI * 0.5);
  grp.add(new THREE.Mesh(rimGeo, rimMat));

  const spokeMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.25,
    metalness: 0.85,
    transparent: ghost,
    opacity: ghost ? 0.35 : 1,
  });
  for (let s = 0; s < 5; s++) {
    const spokeGeo = new THREE.BoxGeometry(width + 0.012, radius * 0.88, 0.016);
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (s * Math.PI) / 5;
    grp.add(spoke);
  }

  if (hasBrakeDisc && !ghost) {
    const discGeo = new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, 0.012, 20);
    discGeo.rotateZ(Math.PI * 0.5);
    const discMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.22, metalness: 0.95 });
    grp.add(new THREE.Mesh(discGeo, discMat));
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
    ? new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.35, wireframe: false })
    : new THREE.MeshPhysicalMaterial({
        color: livery.primaryHex,
        roughness: 0.22,
        metalness: 0.28,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
      });

  const secondaryMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#0284c7', transparent: true, opacity: 0.3 })
    : new THREE.MeshStandardMaterial({
        color: livery.secondaryHex,
        map: config.style === 'aero-apex' ? getCarbonTexture() : null,
        roughness: 0.38,
        metalness: 0.35,
      });

  const accentMat = ghost
    ? new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.4 })
    : new THREE.MeshPhysicalMaterial({
        color: livery.accentHex,
        roughness: 0.2,
        metalness: 0.45,
        clearcoat: 0.7,
      });

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    roughness: 0.2,
    metalness: 0.92,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const seatMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    roughness: 0.7,
    metalness: 0.1,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });

  const bodyOrigin = new THREE.Group();
  root.add(bodyOrigin);

  const floorY = -config.cogHeightM + 0.095;
  const frontZ = -config.cogRearBias * config.wheelbaseM;
  const rearZ = (1 - config.cogRearBias) * config.wheelbaseM;

  // 1. Floor tray & tubular chassis
  const floorTray = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.025, config.wheelbaseM + 0.36),
    secondaryMat
  );
  floorTray.position.set(0, floorY, -0.05);
  floorTray.castShadow = !ghost;
  floorTray.receiveShadow = !ghost;
  bodyOrigin.add(floorTray);

  for (const sx of [-0.21, 0.21]) {
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, config.wheelbaseM + 0.42, 12),
      steelMat
    );
    rail.rotation.x = Math.PI * 0.5;
    rail.position.set(sx, floorY + 0.026, -0.04);
    rail.castShadow = !ghost;
    bodyOrigin.add(rail);
  }

  // Front tie-rods & axle beam
  const frontBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, config.frontTrackM - 0.12, 12),
    steelMat
  );
  frontBeam.rotation.z = Math.PI * 0.5;
  frontBeam.position.set(0, floorY + 0.035, frontZ);
  bodyOrigin.add(frontBeam);

  // Visible steering tie-rods angled back from kingpins to steering column
  for (const side of [-1, 1]) {
    const tieRod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 8), steelMat);
    tieRod.rotation.z = Math.PI * 0.5;
    tieRod.rotation.y = side * 0.24;
    tieRod.position.set(side * 0.23, floorY + 0.055, frontZ + 0.04);
    bodyOrigin.add(tieRod);
  }

  const rearAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, config.rearTrackM - 0.08, 12),
    steelMat
  );
  rearAxle.rotation.z = Math.PI * 0.5;
  rearAxle.position.set(0, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
  bodyOrigin.add(rearAxle);

  // 2. Beveled Aero Nose Cone & Nassau Fairing
  const noseGeo = makeExtrudedNoseGeometry();
  const noseCone = new THREE.Mesh(noseGeo, primaryMat);
  noseCone.position.set(0, floorY + 0.03, frontZ + 0.02);
  noseCone.rotation.x = 0.08;
  noseCone.castShadow = !ghost;
  noseCone.receiveShadow = !ghost;
  bodyOrigin.add(noseCone);

  const frontLip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.14), accentMat);
  frontLip.position.set(0, floorY + 0.035, frontZ - 0.36);
  frontLip.castShadow = !ghost;
  bodyOrigin.add(frontLip);

  const nassau = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.23, 0.16), primaryMat);
  nassau.position.set(0, floorY + 0.21, frontZ + 0.14);
  nassau.rotation.x = -0.38;
  nassau.castShadow = !ghost;
  bodyOrigin.add(nassau);

  // Racing number plate on Nassau panel
  if (!ghost) {
    const numTex = makeNumberPlateTexture(options?.raceNumber ?? '07', '#f8fafc', '#0f172a');
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.MeshBasicMaterial({ map: numTex })
    );
    plate.position.set(0, floorY + 0.23, frontZ + 0.055);
    plate.rotation.x = -Math.PI * 0.5 + 0.48;
    bodyOrigin.add(plate);
  }

  // Sculpted Side Pods
  const podWidth = config.style === 'volt-racer' ? 0.19 : 0.17;
  const podGeo = makeSidePodGeometry(podWidth, 0.72);
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(podGeo, primaryMat);
    pod.position.set(side * (config.rearTrackM * 0.36), floorY + 0.02, 0.02);
    pod.castShadow = !ghost;
    pod.receiveShadow = !ghost;
    bodyOrigin.add(pod);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(podWidth + 0.02, 0.025, 0.48), accentMat);
    stripe.position.set(side * (config.rearTrackM * 0.36), floorY + 0.145, 0.02);
    bodyOrigin.add(stripe);
  }

  // GT-Pod full wrap-around bumper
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

  // Aero-Apex / Superkart high rear spoiler
  if (config.style === 'aero-apex' || config.style === 'superkart') {
    const wingMat = config.style === 'aero-apex' ? secondaryMat : primaryMat;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(config.rearTrackM * 0.92, 0.032, 0.24), wingMat);
    wing.position.set(0, floorY + 0.52, rearZ + 0.24);
    wing.rotation.x = 0.12;
    wing.castShadow = !ghost;
    bodyOrigin.add(wing);

    for (const side of [-1, 1]) {
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.28), accentMat);
      endplate.position.set(side * config.rearTrackM * 0.46, floorY + 0.50, rearZ + 0.24);
      bodyOrigin.add(endplate);

      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.36, 0.06), steelMat);
      strut.position.set(side * 0.18, floorY + 0.34, rearZ + 0.20);
      bodyOrigin.add(strut);
    }
  }

  // Powertrain unit
  if (config.style === 'volt-racer') {
    const batPack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.34), primaryMat);
    batPack.position.set(0, floorY + 0.15, rearZ + 0.08);
    batPack.castShadow = !ghost;
    bodyOrigin.add(batPack);
  } else {
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.26), steelMat);
    engineBlock.position.set(0.18, floorY + 0.14, rearZ - 0.05);
    engineBlock.castShadow = !ghost;
    bodyOrigin.add(engineBlock);

    if (config.style === 'superkart' || config.style === 'aero-apex') {
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.055, 0.44, 14), steelMat);
      exhaust.rotation.x = Math.PI * 0.45;
      exhaust.position.set(0.22, floorY + 0.25, rearZ + 0.14);
      bodyOrigin.add(exhaust);
    }
  }

  // 3. Bucket Seat & Driver
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.40, 0.06), seatMat);
  seatBack.position.set(0, floorY + 0.24, 0.18);
  seatBack.rotation.x = -0.32;
  seatBack.castShadow = !ghost;
  bodyOrigin.add(seatBack);

  const suitMat = new THREE.MeshStandardMaterial({
    color: livery.secondaryHex,
    roughness: 0.65,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.16), suitMat);
  torso.position.set(0, floorY + 0.28, 0.12);
  torso.rotation.x = -0.25;
  torso.castShadow = !ghost;
  bodyOrigin.add(torso);

  for (const side of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.36, 12), suitMat);
    thigh.rotation.x = Math.PI * 0.48;
    thigh.position.set(side * 0.10, floorY + 0.12, -0.14);
    bodyOrigin.add(thigh);
  }

  // Driver Helmet
  const driverHeadGroup = new THREE.Group();
  driverHeadGroup.position.set(0, floorY + 0.55, 0.17);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 20, 16), primaryMat);
  helmet.castShadow = !ghost;
  driverHeadGroup.add(helmet);
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.08, 0.12),
    new THREE.MeshPhysicalMaterial({ color: '#090d16', roughness: 0.06, metalness: 0.9, clearcoat: 1 })
  );
  visor.position.set(0, 0.01, -0.09);
  driverHeadGroup.add(visor);
  bodyOrigin.add(driverHeadGroup);

  // 4. Steering Column, Alcantara Racing Wheel, MyChron Dash & Gloved Hands/Forearms
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.42, 12), steelMat);
  column.position.set(0, floorY + 0.25, frontZ + 0.22);
  column.rotation.x = -0.82;
  bodyOrigin.add(column);

  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.position.set(0, floorY + 0.39, frontZ + 0.37);
  steeringWheelGroup.rotation.x = -0.38;
  bodyOrigin.add(steeringWheelGroup);

  const wheelRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.135, 0.016, 12, 32),
    new THREE.MeshStandardMaterial({
      color: '#111827',
      roughness: 0.72,
      metalness: 0.15,
      transparent: ghost,
      opacity: ghost ? 0.35 : 1,
    })
  );
  steeringWheelGroup.add(wheelRim);

  // Top center marker tape
  const topTape = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.036, 0.036), accentMat);
  topTape.position.set(0, 0.135, 0);
  steeringWheelGroup.add(topTape);

  // Brushed hub spokes
  steeringWheelGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.026, 0.012), steelMat));
  const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.12, 0.012), steelMat);
  spokeV.position.set(0, -0.06, 0);
  steeringWheelGroup.add(spokeV);

  // MyChron-style Live Digital Steering Wheel Dash (CanvasTexture)
  const dashCanvas = document.createElement('canvas');
  dashCanvas.width = 256;
  dashCanvas.height = 160;
  const dashCtx = dashCanvas.getContext('2d')!;
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  dashTex.colorSpace = THREE.SRGBColorSpace;

  if (!ghost) {
    const dashHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.115, 0.075, 0.018),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.4 })
    );
    dashHousing.position.set(0, 0.035, 0.012);
    steeringWheelGroup.add(dashHousing);

    const dashScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.102, 0.064),
      new THREE.MeshBasicMaterial({ map: dashTex })
    );
    dashScreen.position.set(0, 0.035, 0.022);
    steeringWheelGroup.add(dashScreen);
  }

  // Gloved hands & forearms gripping 9-and-3
  const gloveMat = new THREE.MeshStandardMaterial({
    color: livery.primaryHex,
    roughness: 0.48,
    transparent: ghost,
    opacity: ghost ? 0.3 : 1,
  });
  for (const side of [-1, 1]) {
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.078, 0.056), gloveMat);
    glove.position.set(side * 0.135, 0, 0.015);
    steeringWheelGroup.add(glove);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.24, 10), suitMat);
    forearm.rotation.x = Math.PI * 0.36;
    forearm.rotation.z = side * -0.22;
    forearm.position.set(side * 0.15, -0.05, 0.12);
    steeringWheelGroup.add(forearm);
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

  const wheelMeshRL = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost);
  wheelMeshRL.position.copy(wheelLocalOffsets[2]);
  bodyOrigin.add(wheelMeshRL);

  const wheelMeshRR = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false, ghost);
  wheelMeshRR.position.copy(wheelLocalOffsets[3]);
  bodyOrigin.add(wheelMeshRR);

  let lastDashDrawMs = 0;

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

      // Update steering wheel LCD dash at ~20 Hz
      const now = performance.now();
      if (!ghost && now - lastDashDrawMs >= 45) {
        lastDashDrawMs = now;
        dashCtx.fillStyle = '#09111f';
        dashCtx.fillRect(0, 0, 256, 160);

        // 10 Shift LEDs across top
        const rpmFrac = THREE.MathUtils.clamp(tel.rpm / Math.max(1, cfg.redlineRpm), 0, 1.05);
        for (let i = 0; i < 10; i++) {
          const lit = rpmFrac >= (i + 1) / 10.5;
          dashCtx.fillStyle = lit
            ? i < 4
              ? '#22c55e'
              : i < 7
                ? '#f59e0b'
                : '#ef4444'
            : '#1e293b';
          dashCtx.fillRect(14 + i * 23, 10, 18, 12);
        }

        // Speed & Gear
        dashCtx.fillStyle = '#f8fafc';
        dashCtx.font = 'bold 54px monospace';
        dashCtx.textAlign = 'left';
        dashCtx.fillText(Math.round(tel.speedKmh).toString().padStart(3, ' '), 14, 86);

        dashCtx.fillStyle = '#38bdf8';
        dashCtx.font = 'bold 48px monospace';
        dashCtx.textAlign = 'right';
        const gearStr = cfg.drivetrainType === 'sequential' ? `G${tel.gear}` : 'DD';
        dashCtx.fillText(gearStr, 242, 86);

        // RPM & Lap / Delta
        dashCtx.fillStyle = '#94a3b8';
        dashCtx.font = 'bold 20px monospace';
        dashCtx.textAlign = 'left';
        dashCtx.fillText(`${Math.round(tel.rpm)} RPM`, 16, 118);

        if (dash) {
          dashCtx.fillStyle = '#e2e8f0';
          dashCtx.fillText(dash.lapText, 16, 146);
          dashCtx.fillStyle = dash.deltaPositive ? '#f87171' : '#4ade80';
          dashCtx.textAlign = 'right';
          dashCtx.fillText(dash.deltaText, 240, 146);
        }
        dashTex.needsUpdate = true;
      }
    },
  };
}
