import * as THREE from 'three';
import type { KartConfig, KartTelemetry } from '@apex/shared';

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
  updateFromTelemetry(tel: KartTelemetry, config: KartConfig): void;
  setHeadVisible(visible: boolean): void;
}

function makeTire(radius: number, width: number, hasBrakeDisc: boolean): THREE.Group {
  const grp = new THREE.Group();

  const rubberMat = new THREE.MeshStandardMaterial({
    color: '#18191c',
    roughness: 0.72,
    metalness: 0.05,
  });
  const sidewallMat = new THREE.MeshStandardMaterial({
    color: '#22252a',
    roughness: 0.6,
    metalness: 0.08,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.25,
    metalness: 0.85,
  });

  // Main tire tread cylinder oriented along X
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI * 0.5);
  const tire = new THREE.Mesh(tireGeo, rubberMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  grp.add(tire);

  // Subtle sidewall band
  const bandGeo = new THREE.CylinderGeometry(radius * 0.78, radius * 0.78, width + 0.004, 20);
  bandGeo.rotateZ(Math.PI * 0.5);
  grp.add(new THREE.Mesh(bandGeo, sidewallMat));

  // Alloy wheel rim
  const rimGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.01, 16);
  rimGeo.rotateZ(Math.PI * 0.5);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  grp.add(rim);

  // Spoke hub cap for clear rotation visibility
  const spokeMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.3, metalness: 0.8 });
  for (let s = 0; s < 3; s++) {
    const spokeGeo = new THREE.BoxGeometry(width + 0.014, radius * 0.85, 0.018);
    const spoke = new THREE.Mesh(spokeGeo, spokeMat);
    spoke.rotation.x = (s * Math.PI) / 3;
    grp.add(spoke);
  }

  if (hasBrakeDisc) {
    const discGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, 0.01, 18);
    discGeo.rotateZ(Math.PI * 0.5);
    const discMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.28, metalness: 0.9 });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.x = 0;
    grp.add(disc);
  }

  return grp;
}

export function createKartVisualRig(config: KartConfig, liveryIndex = 0): KartVisualRig {
  const livery = config.liveries[liveryIndex] ?? config.liveries[0]!;
  const root = new THREE.Group();

  const primaryMat = new THREE.MeshStandardMaterial({
    color: livery.primaryHex,
    roughness: 0.24,
    metalness: 0.35,
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: livery.secondaryHex,
    roughness: 0.42,
    metalness: 0.25,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: livery.accentHex,
    roughness: 0.28,
    metalness: 0.45,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#64748b',
    roughness: 0.3,
    metalness: 0.85,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.65,
    metalness: 0.1,
  });

  // Shift visual chassis relative to CoG origin so wheels sit cleanly at y = -cogHeightM + R
  const bodyOrigin = new THREE.Group();
  root.add(bodyOrigin);

  const floorY = -config.cogHeightM + 0.095;
  const frontZ = -config.cogRearBias * config.wheelbaseM;
  const rearZ = (1 - config.cogRearBias) * config.wheelbaseM;

  // 1. Floor tray & main tubular rails
  const floorTray = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, config.wheelbaseM + 0.36), secondaryMat);
  floorTray.position.set(0, floorY, -0.05);
  floorTray.castShadow = true;
  floorTray.receiveShadow = true;
  bodyOrigin.add(floorTray);

  for (const sx of [-0.21, 0.21]) {
    const rail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, config.wheelbaseM + 0.42, 10),
      steelMat
    );
    rail.rotation.x = Math.PI * 0.5;
    rail.position.set(sx, floorY + 0.025, -0.04);
    rail.castShadow = true;
    bodyOrigin.add(rail);
  }

  // Front & rear axles
  const frontBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, config.frontTrackM - 0.12, 10),
    steelMat
  );
  frontBeam.rotation.z = Math.PI * 0.5;
  frontBeam.position.set(0, floorY + 0.035, frontZ);
  bodyOrigin.add(frontBeam);

  const rearAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, config.rearTrackM - 0.08, 12),
    steelMat
  );
  rearAxle.rotation.z = Math.PI * 0.5;
  rearAxle.position.set(0, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
  bodyOrigin.add(rearAxle);

  // 2. Style-specific bodywork (matching uploaded Concept Sheet)
  // Front Nassau panel / nose cone
  const noseCone = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.44), primaryMat);
  noseCone.position.set(0, floorY + 0.10, frontZ - 0.14);
  noseCone.rotation.x = 0.14;
  noseCone.castShadow = true;
  bodyOrigin.add(noseCone);

  const noseTip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.075, 0.22), accentMat);
  noseTip.position.set(0, floorY + 0.055, frontZ - 0.36);
  noseTip.castShadow = true;
  bodyOrigin.add(noseTip);

  // Steering fairing (Nassau upright panel)
  const nassau = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.16), primaryMat);
  nassau.position.set(0, floorY + 0.22, frontZ + 0.12);
  nassau.rotation.x = -0.35;
  nassau.castShadow = true;
  bodyOrigin.add(nassau);

  // Side pods
  const podWidth = config.style === 'volt-racer' ? 0.18 : 0.16;
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(podWidth, 0.15, 0.72), primaryMat);
    pod.position.set(side * (config.rearTrackM * 0.36), floorY + 0.09, 0.02);
    pod.castShadow = true;
    pod.receiveShadow = true;
    bodyOrigin.add(pod);

    const podStripe = new THREE.Mesh(new THREE.BoxGeometry(podWidth + 0.01, 0.04, 0.56), accentMat);
    podStripe.position.set(side * (config.rearTrackM * 0.36), floorY + 0.12, 0.02);
    bodyOrigin.add(podStripe);
  }

  // GT-Pod full wrap-around protective bumper
  if (config.style === 'gt-pod') {
    const bumperMat = secondaryMat;
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(config.frontTrackM + 0.16, 0.09, 0.10), bumperMat);
    frontBumper.position.set(0, floorY + 0.05, frontZ - 0.44);
    frontBumper.castShadow = true;
    bodyOrigin.add(frontBumper);

    for (const side of [-1, 1]) {
      const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, config.wheelbaseM + 0.55), bumperMat);
      sideRail.position.set(side * (config.rearTrackM * 0.49), floorY + 0.05, -0.04);
      sideRail.castShadow = true;
      bodyOrigin.add(sideRail);
    }
  }

  // Aero-Apex / Superkart high rear spoiler
  if (config.style === 'aero-apex' || config.style === 'superkart') {
    const wingMat = config.style === 'aero-apex' ? secondaryMat : primaryMat;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(config.rearTrackM * 0.92, 0.035, 0.24), wingMat);
    wing.position.set(0, floorY + 0.52, rearZ + 0.24);
    wing.rotation.x = 0.12;
    wing.castShadow = true;
    bodyOrigin.add(wing);

    for (const side of [-1, 1]) {
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.28), accentMat);
      endplate.position.set(side * config.rearTrackM * 0.46, floorY + 0.50, rearZ + 0.24);
      bodyOrigin.add(endplate);

      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.36, 0.06), steelMat);
      strut.position.set(side * 0.18, floorY + 0.34, rearZ + 0.20);
      bodyOrigin.add(strut);
    }
  }

  // Powertrain unit at rear
  if (config.style === 'volt-racer') {
    const batPack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.34), primaryMat);
    batPack.position.set(0, floorY + 0.15, rearZ + 0.08);
    batPack.castShadow = true;
    bodyOrigin.add(batPack);
  } else {
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.26), steelMat);
    engineBlock.position.set(0.18, floorY + 0.14, rearZ - 0.05);
    engineBlock.castShadow = true;
    bodyOrigin.add(engineBlock);

    if (config.style === 'superkart' || config.style === 'aero-apex') {
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.055, 0.42, 12), steelMat);
      exhaust.rotation.x = Math.PI * 0.45;
      exhaust.position.set(0.22, floorY + 0.25, rearZ + 0.14);
      bodyOrigin.add(exhaust);
    }
  }

  // 3. Bucket Seat & Driver
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.40, 0.06), seatMat);
  seatBack.position.set(0, floorY + 0.24, 0.18);
  seatBack.rotation.x = -0.32;
  seatBack.castShadow = true;
  bodyOrigin.add(seatBack);

  const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.32), seatMat);
  seatBase.position.set(0, floorY + 0.06, 0.03);
  bodyOrigin.add(seatBase);

  // Driver torso & legs (visible looking down in 1st person!)
  const suitMat = new THREE.MeshStandardMaterial({ color: secondaryMat.color, roughness: 0.6 });
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.16), suitMat);
  torso.position.set(0, floorY + 0.28, 0.12);
  torso.rotation.x = -0.25;
  torso.castShadow = true;
  bodyOrigin.add(torso);

  for (const side of [-1, 1]) {
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.36, 10), suitMat);
    thigh.rotation.x = Math.PI * 0.48;
    thigh.position.set(side * 0.10, floorY + 0.12, -0.14);
    bodyOrigin.add(thigh);
  }

  // Driver helmet (hidden in 1st-person driver camera, visible in chase/orbit)
  const driverHeadGroup = new THREE.Group();
  driverHeadGroup.position.set(0, floorY + 0.55, 0.17);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 18, 14), primaryMat);
  helmet.castShadow = true;
  driverHeadGroup.add(helmet);
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.08, 0.12),
    new THREE.MeshStandardMaterial({ color: '#090d16', roughness: 0.1, metalness: 0.9 })
  );
  visor.position.set(0, 0.01, -0.09);
  driverHeadGroup.add(visor);
  bodyOrigin.add(driverHeadGroup);

  // 4. Steering Column, 1:1 Steering Wheel & Gloved Hands
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.42, 10), steelMat);
  column.position.set(0, floorY + 0.25, frontZ + 0.22);
  column.rotation.x = -0.82;
  bodyOrigin.add(column);

  const steeringWheelGroup = new THREE.Group();
  steeringWheelGroup.position.set(0, floorY + 0.39, frontZ + 0.37);
  steeringWheelGroup.rotation.x = -0.38;
  bodyOrigin.add(steeringWheelGroup);

  const wheelRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.135, 0.016, 10, 28),
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.55, metalness: 0.2 })
  );
  steeringWheelGroup.add(wheelRim);

  // Top center marker (pro motorsport tape)
  const topTape = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.036, 0.036),
    accentMat
  );
  topTape.position.set(0, 0.135, 0);
  steeringWheelGroup.add(topTape);

  // Spokes
  const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.028, 0.012), steelMat);
  steeringWheelGroup.add(spokeH);
  const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.12, 0.012), steelMat);
  spokeV.position.set(0, -0.06, 0);
  steeringWheelGroup.add(spokeV);

  // Gloved hands gripping 9-and-3 on the steering wheel
  const gloveMat = new THREE.MeshStandardMaterial({ color: livery.primaryHex, roughness: 0.45 });
  for (const side of [-1, 1]) {
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.075, 0.055), gloveMat);
    glove.position.set(side * 0.135, 0, 0.015);
    steeringWheelGroup.add(glove);
  }

  // 5. Four Wheels (Pivots for FL/FR steering + Wheel groups for spin)
  const halfF = config.frontTrackM * 0.5;
  const halfR = config.rearTrackM * 0.5;

  const wheelPivotFL = new THREE.Group();
  wheelPivotFL.position.set(-halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ);
  bodyOrigin.add(wheelPivotFL);
  const wheelMeshFL = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes);
  wheelPivotFL.add(wheelMeshFL);

  const wheelPivotFR = new THREE.Group();
  wheelPivotFR.position.set(halfF, -config.cogHeightM + config.frontWheelRadiusM, frontZ);
  bodyOrigin.add(wheelPivotFR);
  const wheelMeshFR = makeTire(config.frontWheelRadiusM, config.frontWheelWidthM, config.hasFrontBrakes);
  wheelPivotFR.add(wheelMeshFR);

  const wheelMeshRL = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false);
  wheelMeshRL.position.set(-halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
  bodyOrigin.add(wheelMeshRL);

  const wheelMeshRR = makeTire(config.rearWheelRadiusM, config.rearWheelWidthM, false);
  wheelMeshRR.position.set(halfR, -config.cogHeightM + config.rearWheelRadiusM, rearZ);
  bodyOrigin.add(wheelMeshRR);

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
    setHeadVisible(visible: boolean) {
      driverHeadGroup.visible = visible;
    },
    updateFromTelemetry(tel: KartTelemetry, cfg: KartConfig) {
      // 1:1 steering wheel visual rotation (clockwise = positive steer = right turn)
      steeringWheelGroup.rotation.z = -(tel.steerAngleDeg * Math.PI) / 180 * 1.35;

      const [fl, fr, rl, rr] = tel.wheels;
      // Front steer pivots (turning right = -Y rotation in Three.js)
      wheelPivotFL.rotation.y = -fl.steerAngleRad;
      wheelPivotFR.rotation.y = -fr.steerAngleRad;

      // Wheel spin (moving forward along -Z rotates wheels around -X)
      wheelMeshFL.rotation.x = -fl.spinAngleRad;
      wheelMeshFR.rotation.x = -fr.spinAngleRad;
      wheelMeshRL.rotation.x = -rl.spinAngleRad;
      wheelMeshRR.rotation.x = -rr.spinAngleRad;

      // Vertical suspension compression & visible inside rear wheel lift
      const baseFY = -cfg.cogHeightM + cfg.frontWheelRadiusM;
      const baseRY = -cfg.cogHeightM + cfg.rearWheelRadiusM;
      wheelPivotFL.position.y = baseFY + (fl.contact ? fl.suspensionCompressionM - 0.008 : -0.015);
      wheelPivotFR.position.y = baseFY + (fr.contact ? fr.suspensionCompressionM - 0.008 : -0.015);
      wheelMeshRL.position.y = baseRY + (rl.normalLoadN > 15 ? rl.suspensionCompressionM - 0.008 : 0.018);
      wheelMeshRR.position.y = baseRY + (rr.normalLoadN > 15 ? rr.suspensionCompressionM - 0.008 : 0.018);
    },
  };
}
