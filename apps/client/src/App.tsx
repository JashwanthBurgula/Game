import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  FIXED_DT,
  KART_CONFIGS,
  KartWorld,
  PredictionEngine,
  initPhysics,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
  type Quat,
  type ReconciliationMetrics,
  type Vec3,
} from '@apex/shared';
import { InputController } from './input/keyboard.js';
import { GameNetClient, type NetStats } from './net/clientNet.js';
import { createKartVisualRig, type KartVisualRig } from './render/kartMesh.js';
import { buildProvingGround, provingGroundSurfaceQuery } from './render/provingGround.js';
import { TelemetryOverlay, type Phase1CameraMode } from './ui/TelemetryOverlay.js';
import { TouchControls, type TouchInputState } from './ui/TouchControls.js';

const LOCAL_KART_ID = 'player';
const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
};

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export const App: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const [kartId, setKartId] = useState<KartClassId>('pro-shifter-kz');
  const [cameraMode, setCameraMode] = useState<Phase1CameraMode>('driver');
  const [telemetryVisible, setTelemetryVisible] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 780 : true
  );
  const [fps, setFps] = useState(60);
  const [telemetry, setTelemetry] = useState<KartTelemetry | null>(null);
  const [liveInput, setLiveInput] = useState<KartInput>(ZERO_INPUT);
  const [touchEnabled, setTouchEnabled] = useState<boolean>(isCoarsePointer);
  const [netemEnabled, setNetemEnabled] = useState(true);
  const [roomInput, setRoomInput] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || 'FLAT01').toUpperCase().slice(0, 6);
  });
  const [netStats, setNetStats] = useState<NetStats>({
    connected: false,
    roomId: '',
    playerId: '',
    rttMs: 0,
    remoteCount: 0,
    lastError: null,
  });
  const [reconcileMetrics, setReconcileMetrics] = useState<ReconciliationMetrics>({
    lastPosErrorM: 0,
    maxPosErrorM: 0,
    reconcileCount: 0,
    hardSnapCount: 0,
    pendingInputs: 0,
  });

  const kartIdRef = useRef<KartClassId>(kartId);
  const cameraModeRef = useRef<Phase1CameraMode>(cameraMode);
  const worldRef = useRef<KartWorld | null>(null);
  const predRef = useRef<PredictionEngine | null>(null);
  const netRef = useRef<GameNetClient>(new GameNetClient());
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rigRef = useRef<KartVisualRig | null>(null);
  const remoteRigsRef = useRef<Map<string, { rig: KartVisualRig; kartId: KartClassId; spin: number }>>(
    new Map()
  );
  const touchStateRef = useRef<TouchInputState>({
    steer: 0,
    throttle: 0,
    brake: 0,
    shiftUp: false,
    shiftDown: false,
  });
  const netSeqRef = useRef(0);

  const spawnLocalKart = useCallback(
    (nextKartId: KartClassId, pos?: Vec3, yawRad = 0) => {
      const kw = worldRef.current;
      const scene = sceneRef.current;
      if (!kw || !scene) return;

      if (rigRef.current) {
        scene.remove(rigRef.current.root);
      }
      kw.removeKart(LOCAL_KART_ID);

      const cfg = KART_CONFIGS[nextKartId];
      kw.addKart({
        id: LOCAL_KART_ID,
        kartId: nextKartId,
        pos: pos ?? { x: 0, y: cfg.cogHeightM, z: 10 },
        yawRad,
      });

      const rig = createKartVisualRig(cfg, 0);
      rig.setHeadVisible(cameraModeRef.current !== 'driver');
      scene.add(rig.root);
      rigRef.current = rig;
      kartIdRef.current = nextKartId;

      const pred = new PredictionEngine(kw, LOCAL_KART_ID);
      predRef.current = pred;
      netSeqRef.current = 0;
    },
    []
  );

  const handleSelectKart = useCallback(
    (nextId: KartClassId) => {
      if (netRef.current.stats.connected) return;
      setKartId(nextId);
      kartIdRef.current = nextId;
      spawnLocalKart(nextId);
    },
    [spawnLocalKart]
  );

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) => {
      const next: Phase1CameraMode =
        prev === 'driver' ? 'chase' : prev === 'chase' ? 'orbit' : 'driver';
      cameraModeRef.current = next;
      rigRef.current?.setHeadVisible(next !== 'driver');
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    if (netRef.current.stats.connected) return;
    spawnLocalKart(kartIdRef.current);
  }, [spawnLocalKart]);

  const handleConnectOnline = useCallback(() => {
    const wsUrl =
      import.meta.env.VITE_WS_URL ||
      `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:3001`;
    const chosenKart = kartIdRef.current;

    netRef.current.connect({
      url: wsUrl,
      roomId: roomInput || 'FLAT01',
      name: `Driver_${Math.floor(Math.random() * 900 + 100)}`,
      kartId: chosenKart,
      netemRttMs: netemEnabled ? 150 : 0,
      netemLossPct: netemEnabled ? 2 : 0,
      onWelcome: (w) => {
        spawnLocalKart(w.kartId, w.spawnPos, w.spawnYawRad);
      },
      onReconcile: (ackSeq, mine) => {
        predRef.current?.reconcile(ackSeq, mine);
      },
    });
  }, [netemEnabled, roomInput, spawnLocalKart]);

  const handleDisconnectOnline = useCallback(() => {
    netRef.current.disconnect();
    const scene = sceneRef.current;
    if (scene) {
      for (const [, entry] of remoteRigsRef.current) {
        scene.remove(entry.rig.root);
      }
      remoteRigsRef.current.clear();
    }
    spawnLocalKart(kartIdRef.current);
  }, [spawnLocalKart]);

  useEffect(() => {
    let disposed = false;
    let rafId = 0;

    const inputCtrl = new InputController();
    inputCtrl.attach();

    const host = canvasHostRef.current!;
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const proving = buildProvingGround(scene);

    const camera = new THREE.PerspectiveCamera(
      90,
      host.clientWidth / Math.max(1, host.clientHeight),
      0.04,
      650
    );

    const onResize = () => {
      if (!host) return;
      camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    };
    window.addEventListener('resize', onResize);

    let orbitAngle = 0.65;

    (async () => {
      await initPhysics();
      if (disposed) return;

      const kw = new KartWorld(provingGroundSurfaceQuery);
      kw.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
      worldRef.current = kw;
      spawnLocalKart(kartIdRef.current);
      setReady(true);

      let prevTime = performance.now();
      let accumulator = 0;
      let netAccumulator = 0;
      let frameCount = 0;
      let fpsAccum = 0;
      let hudAccum = 0;

      let prevPose: { pos: Vec3; rot: Quat } = kw.getKartPose(LOCAL_KART_ID)!;
      let currPose: { pos: Vec3; rot: Quat } = prevPose;
      let latestInput: KartInput = ZERO_INPUT;

      const qPrev = new THREE.Quaternion();
      const qCurr = new THREE.Quaternion();
      const qInterp = new THREE.Quaternion();
      const pInterp = new THREE.Vector3();
      const camTarget = new THREE.Vector3();
      const camPos = new THREE.Vector3();
      const netStepDt = 1 / 60;

      const tick = (now: number) => {
        if (disposed) return;
        rafId = requestAnimationFrame(tick);

        const rawDt = (now - prevTime) * 0.001;
        prevTime = now;
        const frameDt = Math.min(rawDt, 0.05);

        const actions = inputCtrl.consumeActions();
        if (actions.toggleTelemetry) setTelemetryVisible((v) => !v);
        if (actions.resetKart && !netRef.current.stats.connected) spawnLocalKart(kartIdRef.current);
        if (actions.cycleCamera) handleCycleCamera();

        const isOnline = netRef.current.stats.connected && predRef.current !== null;

        if (isOnline) {
          // 60 Hz prediction step matching server's 60 Hz (2x120 Hz) authority tick
          netAccumulator += frameDt;
          while (netAccumulator >= netStepDt) {
            const telBefore = kw.getKartTelemetry(LOCAL_KART_ID);
            latestInput = inputCtrl.sample(netStepDt, telBefore?.speedMps ?? 0, touchStateRef.current);
            prevPose = kw.getKartPose(LOCAL_KART_ID) ?? currPose;
            netSeqRef.current += 1;
            predRef.current!.stepTick(netSeqRef.current, latestInput);
            netRef.current.sendInput(netSeqRef.current, latestInput);
            currPose = kw.getKartPose(LOCAL_KART_ID)!;
            netAccumulator -= netStepDt;
          }
          predRef.current!.stepVisualSmoothing(frameDt);
        } else {
          accumulator += frameDt;
          while (accumulator >= FIXED_DT) {
            const telBefore = kw.getKartTelemetry(LOCAL_KART_ID);
            latestInput = inputCtrl.sample(FIXED_DT, telBefore?.speedMps ?? 0, touchStateRef.current);
            prevPose = currPose;
            kw.step({ [LOCAL_KART_ID]: latestInput }, FIXED_DT);
            currPose = kw.getKartPose(LOCAL_KART_ID)!;
            accumulator -= FIXED_DT;
          }
        }

        const stepSpan = isOnline ? netStepDt : FIXED_DT;
        const alpha = (isOnline ? netAccumulator : accumulator) / stepSpan;
        pInterp.set(
          prevPose.pos.x + (currPose.pos.x - prevPose.pos.x) * alpha,
          prevPose.pos.y + (currPose.pos.y - prevPose.pos.y) * alpha,
          prevPose.pos.z + (currPose.pos.z - prevPose.pos.z) * alpha
        );
        qPrev.set(prevPose.rot.x, prevPose.rot.y, prevPose.rot.z, prevPose.rot.w);
        qCurr.set(currPose.rot.x, currPose.rot.y, currPose.rot.z, currPose.rot.w);
        qInterp.slerpQuaternions(qPrev, qCurr, alpha);

        if (isOnline && predRef.current) {
          const smoothed = predRef.current.getVisualSmoothedPose(
            { x: pInterp.x, y: pInterp.y, z: pInterp.z },
            { x: qInterp.x, y: qInterp.y, z: qInterp.z, w: qInterp.w }
          );
          pInterp.set(smoothed.pos.x, smoothed.pos.y, smoothed.pos.z);
          qInterp.set(smoothed.rot.x, smoothed.rot.y, smoothed.rot.z, smoothed.rot.w);
        }

        const rig = rigRef.current;
        const tel = kw.getKartTelemetry(LOCAL_KART_ID);
        const cfg = KART_CONFIGS[kartIdRef.current];

        if (rig && tel) {
          rig.root.position.copy(pInterp);
          rig.root.quaternion.copy(qInterp);
          rig.updateFromTelemetry(tel, cfg);
          proving.updateSunTarget(pInterp.x, pInterp.z);

          const mode = cameraModeRef.current;
          if (mode === 'driver') {
            const swayX = THREE.MathUtils.clamp(-tel.latG * 0.025, -0.04, 0.04);
            const pitchZ = THREE.MathUtils.clamp(tel.lonG * 0.02, -0.03, 0.03);
            const eyeLocal = new THREE.Vector3(swayX, 0.45, 0.10 + pitchZ);
            eyeLocal.applyQuaternion(qInterp).add(pInterp);

            const lookLocal = new THREE.Vector3(swayX * 0.5, 0.34, -4.5);
            lookLocal.applyQuaternion(qInterp).add(pInterp);

            camera.position.copy(eyeLocal);
            camera.up.set(0, 1, 0).applyQuaternion(qInterp);
            camera.lookAt(lookLocal);

            const targetFov = 90 + Math.min(12, tel.speedKmh * 0.09);
            if (Math.abs(camera.fov - targetFov) > 0.1) {
              camera.fov = targetFov;
              camera.updateProjectionMatrix();
            }
          } else if (mode === 'chase') {
            const offset = new THREE.Vector3(0, 1.15, 2.75).applyQuaternion(qInterp).add(pInterp);
            camPos.lerp(offset, 1 - Math.exp(-14 * frameDt));
            camTarget.set(0, 0.25, -1.5).applyQuaternion(qInterp).add(pInterp);
            camera.position.copy(camPos);
            camera.up.set(0, 1, 0);
            camera.lookAt(camTarget);
            if (Math.abs(camera.fov - 75) > 0.1) {
              camera.fov = 75;
              camera.updateProjectionMatrix();
            }
          } else {
            orbitAngle += frameDt * 0.45;
            camera.position.set(
              pInterp.x + Math.cos(orbitAngle) * 3.1,
              pInterp.y + 1.25,
              pInterp.z + Math.sin(orbitAngle) * 3.1
            );
            camera.up.set(0, 1, 0);
            camera.lookAt(pInterp.x, pInterp.y + 0.15, pInterp.z);
            if (Math.abs(camera.fov - 65) > 0.1) {
              camera.fov = 65;
              camera.updateProjectionMatrix();
            }
          }
        }

        // Update interpolated remote karts
        if (isOnline) {
          const remotes = netRef.current.sampleRemotes();
          const activeIds = new Set<string>();
          for (const rk of remotes) {
            activeIds.add(rk.id);
            let entry = remoteRigsRef.current.get(rk.id);
            if (!entry || entry.kartId !== rk.kartId) {
              if (entry) scene.remove(entry.rig.root);
              const rCfg = KART_CONFIGS[rk.kartId];
              const newRig = createKartVisualRig(rCfg, 1);
              newRig.setHeadVisible(true);
              scene.add(newRig.root);
              entry = { rig: newRig, kartId: rk.kartId, spin: 0 };
              remoteRigsRef.current.set(rk.id, entry);
            }
            const rCfg = KART_CONFIGS[rk.kartId];
            entry.rig.root.position.set(rk.pos.x, rk.pos.y, rk.pos.z);
            entry.rig.root.quaternion.set(rk.rot.x, rk.rot.y, rk.rot.z, rk.rot.w);
            entry.rig.wheelPivotFL.rotation.y = -rk.steerAngleRad;
            entry.rig.wheelPivotFR.rotation.y = -rk.steerAngleRad;
            entry.rig.steeringWheelGroup.rotation.z = -rk.steerAngleRad * 1.35;
            entry.spin += (rk.speedMps / rCfg.rearWheelRadiusM) * frameDt;
            entry.rig.wheelMeshFL.rotation.x = -entry.spin;
            entry.rig.wheelMeshFR.rotation.x = -entry.spin;
            entry.rig.wheelMeshRL.rotation.x = -entry.spin;
            entry.rig.wheelMeshRR.rotation.x = -entry.spin;
          }
          for (const [id, entry] of remoteRigsRef.current) {
            if (!activeIds.has(id)) {
              scene.remove(entry.rig.root);
              remoteRigsRef.current.delete(id);
            }
          }
        }

        renderer.render(scene, camera);

        frameCount += 1;
        fpsAccum += frameDt;
        hudAccum += frameDt;
        if (fpsAccum >= 0.5) {
          setFps(Math.round(frameCount / fpsAccum));
          frameCount = 0;
          fpsAccum = 0;
        }
        if (hudAccum >= 0.05 && tel) {
          setTelemetry(tel);
          setLiveInput(latestInput);
          setNetStats({ ...netRef.current.stats });
          if (predRef.current) {
            setReconcileMetrics({ ...predRef.current.metrics });
          }
          hudAccum = 0;
        }
      };

      rafId = requestAnimationFrame(tick);
    })();

    const netInst = netRef.current;
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      inputCtrl.detach();
      netInst.disconnect();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [handleCycleCamera, spawnLocalKart]);

  const cfg = KART_CONFIGS[kartId];

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
      <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />
      {!ready && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#070b14',
            fontSize: 16,
            fontWeight: 600,
          }}
        >
          Initializing Rapier WASM &amp; 120 Hz Vehicle Physics…
        </div>
      )}
      <TelemetryOverlay
        visible={telemetryVisible}
        kartId={kartId}
        cameraMode={cameraMode}
        fps={fps}
        telemetry={telemetry}
        input={liveInput}
        netStats={netStats}
        reconcileMetrics={reconcileMetrics}
        netemEnabled={netemEnabled}
        touchEnabled={touchEnabled}
        roomInput={roomInput}
        onChangeRoomInput={setRoomInput}
        onToggleNetem={() => setNetemEnabled((v) => !v)}
        onToggleTouch={() => setTouchEnabled((v) => !v)}
        onToggleTelemetry={() => setTelemetryVisible((v) => !v)}
        onConnectOnline={handleConnectOnline}
        onDisconnectOnline={handleDisconnectOnline}
        onSelectKart={handleSelectKart}
        onCycleCamera={handleCycleCamera}
        onReset={handleReset}
      />
      <TouchControls
        visible={touchEnabled}
        isSequential={cfg.drivetrainType === 'sequential'}
        touchStateRef={touchStateRef}
      />
    </div>
  );
};
