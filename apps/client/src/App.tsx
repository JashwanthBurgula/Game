import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  FIXED_DT,
  GhostPlayer,
  GhostRecorder,
  KART_CONFIGS,
  KartWorld,
  PHYSICS_VERSION,
  PredictionEngine,
  RaceLapTimer,
  SUNRISE_CIRCUIT,
  formatLapTimeMs,
  initPhysics,
  type GhostRecording,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
  type LapTimingState,
  type Quat,
  type ReconciliationMetrics,
  type Vec3,
} from '@apex/shared';
import { KartAudioEngine } from './audio/kartAudio.js';
import { InputController } from './input/keyboard.js';
import { GameNetClient, type NetStats } from './net/clientNet.js';
import { buildProceduralEnvMap } from './render/envMap.js';
import { createKartVisualRig, type KartVisualRig } from './render/kartMesh.js';
import { KartParticleSystem } from './render/particles.js';
import { buildProvingGround, provingGroundSurfaceQuery } from './render/provingGround.js';
import { buildTrackScene, type TrackSceneHandle } from './render/trackScene.js';
import { CockpitHud, type CameraMode, type VenueMode } from './ui/CockpitHud.js';
import { HelmetVisor } from './ui/HelmetVisor.js';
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

function ghostStorageKey(trackId: string, kartId: KartClassId): string {
  return `apex_ghost_${PHYSICS_VERSION}_${trackId}_${kartId}`;
}

function loadSavedGhost(trackId: string, kartId: KartClassId): GhostRecording | null {
  try {
    const raw = localStorage.getItem(ghostStorageKey(trackId, kartId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GhostRecording;
    if (parsed.physicsVersion !== PHYSICS_VERSION) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveGhost(rec: GhostRecording): void {
  try {
    localStorage.setItem(ghostStorageKey(rec.trackId, rec.kartId), JSON.stringify(rec));
  } catch {
    // ignore storage quota errors
  }
}

export const App: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const [venue, setVenue] = useState<VenueMode>('sunrise-circuit');
  const [kartId, setKartId] = useState<KartClassId>('pro-shifter-kz');
  const [cameraMode, setCameraMode] = useState<CameraMode>('driver');
  const [f3Visible, setF3Visible] = useState(false);
  const [fps, setFps] = useState(60);
  const [telemetry, setTelemetry] = useState<KartTelemetry | null>(null);
  const [liveInput, setLiveInput] = useState<KartInput>(ZERO_INPUT);
  const [touchEnabled, setTouchEnabled] = useState<boolean>(isCoarsePointer);
  const [racingLineEnabled, setRacingLineEnabled] = useState(true);
  const [audioMuted, setAudioMuted] = useState(false);
  const [comfortMode, setComfortMode] = useState(false);
  const [netemEnabled, setNetemEnabled] = useState(false);
  const [roomInput, setRoomInput] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || 'GP0001').toUpperCase().slice(0, 6);
  });

  const [playerPosState, setPlayerPosState] = useState<Vec3>({ x: 0, y: 0, z: 0 });
  const [ghostPosState, setGhostPosState] = useState<Vec3 | null>(null);
  const [remotePosList, setRemotePosList] = useState<Vec3[]>([]);
  const [lapTimingState, setLapTimingState] = useState<LapTimingState>(() =>
    new RaceLapTimer(SUNRISE_CIRCUIT).state
  );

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

  const venueRef = useRef<VenueMode>(venue);
  const kartIdRef = useRef<KartClassId>(kartId);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const comfortModeRef = useRef<boolean>(comfortMode);
  const racingLineRef = useRef<boolean>(racingLineEnabled);

  const worldRef = useRef<KartWorld | null>(null);
  const predRef = useRef<PredictionEngine | null>(null);
  const netRef = useRef<GameNetClient>(new GameNetClient());
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rigRef = useRef<KartVisualRig | null>(null);
  const ghostRigRef = useRef<KartVisualRig | null>(null);
  const trackHandleRef = useRef<TrackSceneHandle | null>(null);
  const provingGroupRef = useRef<THREE.Group | null>(null);
  const audioRef = useRef<KartAudioEngine>(new KartAudioEngine());
  const lapTimerRef = useRef<RaceLapTimer>(new RaceLapTimer(SUNRISE_CIRCUIT));
  const ghostRecRef = useRef<GhostRecorder>(new GhostRecorder());
  const ghostPlayerRef = useRef<GhostPlayer>(new GhostPlayer());

  const remoteRigsRef = useRef<
    Map<string, { rig: KartVisualRig; kartId: KartClassId; spin: number }>
  >(new Map());
  const touchStateRef = useRef<TouchInputState>({
    steer: 0,
    throttle: 0,
    brake: 0,
    shiftUp: false,
    shiftDown: false,
  });
  const netSeqRef = useRef(0);
  const sunriseTrimeshRef = useRef(SUNRISE_CIRCUIT.buildCollisionTrimesh());

  const rebuildVenueWorld = useCallback((targetVenue: VenueMode) => {
    const scene = sceneRef.current;
    if (!scene) return;

    // Clean old venue visuals
    if (trackHandleRef.current) {
      trackHandleRef.current.dispose();
      trackHandleRef.current = null;
    }
    if (provingGroupRef.current) {
      scene.remove(provingGroupRef.current);
      provingGroupRef.current = null;
    }

    let kw: KartWorld;
    if (targetVenue === 'sunrise-circuit') {
      kw = new KartWorld((x, _y, z) => SUNRISE_CIRCUIT.projectPoint(x, z).surface);
      const mesh = sunriseTrimeshRef.current;
      kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.25, 0.35);
      const th = buildTrackScene(scene, SUNRISE_CIRCUIT);
      th.setRacingLineVisible(racingLineRef.current);
      trackHandleRef.current = th;
    } else {
      kw = new KartWorld(provingGroundSurfaceQuery);
      kw.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
      const pg = buildProvingGround(scene);
      provingGroupRef.current = pg.group;
    }

    worldRef.current = kw;
    venueRef.current = targetVenue;
  }, []);

  const spawnLocalKart = useCallback(
    (nextKartId: KartClassId, overridePos?: Vec3, overrideYaw?: number) => {
      const kw = worldRef.current;
      const scene = sceneRef.current;
      if (!kw || !scene) return;

      if (rigRef.current) scene.remove(rigRef.current.root);
      if (ghostRigRef.current) {
        scene.remove(ghostRigRef.current.root);
        ghostRigRef.current = null;
      }
      kw.removeKart(LOCAL_KART_ID);

      const cfg = KART_CONFIGS[nextKartId];
      let spawnPos = overridePos;
      let spawnYaw = overrideYaw ?? 0;

      if (!spawnPos) {
        if (venueRef.current === 'sunrise-circuit') {
          const grid = SUNRISE_CIRCUIT.getGridPose(0);
          spawnPos = { x: grid.pos.x, y: grid.pos.y + cfg.cogHeightM + 0.02, z: grid.pos.z };
          spawnYaw = grid.yawRad;
        } else {
          spawnPos = { x: 0, y: cfg.cogHeightM, z: 10 };
          spawnYaw = 0;
        }
      }

      kw.addKart({
        id: LOCAL_KART_ID,
        kartId: nextKartId,
        pos: spawnPos,
        yawRad: spawnYaw,
      });

      const rig = createKartVisualRig(cfg, 0, { raceNumber: '07' });
      rig.setHeadVisible(cameraModeRef.current !== 'driver');
      scene.add(rig.root);
      rigRef.current = rig;
      kartIdRef.current = nextKartId;

      const pred = new PredictionEngine(kw, LOCAL_KART_ID);
      predRef.current = pred;
      netSeqRef.current = 0;

      // Reset lap timer & ghost
      lapTimerRef.current.reset();
      ghostRecRef.current.startNewLap();
      const savedGhost = loadSavedGhost(SUNRISE_CIRCUIT.def.id, nextKartId);
      ghostPlayerRef.current.setRecording(savedGhost);
      if (savedGhost && venueRef.current === 'sunrise-circuit') {
        const gRig = createKartVisualRig(cfg, 0, { isGhost: true });
        gRig.setHeadVisible(true);
        scene.add(gRig.root);
        ghostRigRef.current = gRig;
      }
    },
    []
  );

  const handleSelectVenue = useCallback(
    (nextVenue: VenueMode) => {
      if (netRef.current.stats.connected) return;
      setVenue(nextVenue);
      venueRef.current = nextVenue;
      rebuildVenueWorld(nextVenue);
      spawnLocalKart(kartIdRef.current);
    },
    [rebuildVenueWorld, spawnLocalKart]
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
      const next: CameraMode = prev === 'driver' ? 'chase' : prev === 'chase' ? 'orbit' : 'driver';
      cameraModeRef.current = next;
      rigRef.current?.setHeadVisible(next !== 'driver');
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    if (netRef.current.stats.connected) return;
    spawnLocalKart(kartIdRef.current);
  }, [spawnLocalKart]);

  const handleToggleRacingLine = useCallback(() => {
    setRacingLineEnabled((prev) => {
      const next = !prev;
      racingLineRef.current = next;
      trackHandleRef.current?.setRacingLineVisible(next);
      return next;
    });
  }, []);

  const handleToggleMute = useCallback(() => {
    audioRef.current.unlock();
    setAudioMuted((prev) => {
      const next = !prev;
      audioRef.current.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleComfort = useCallback(() => {
    setComfortMode((prev) => {
      const next = !prev;
      comfortModeRef.current = next;
      return next;
    });
  }, []);

  const handleConnectOnline = useCallback(() => {
    audioRef.current.unlock();
    const wsUrl =
      import.meta.env.VITE_WS_URL ||
      `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:3001`;
    const chosenKart = kartIdRef.current;

    netRef.current.connect({
      url: wsUrl,
      roomId: roomInput || 'GP0001',
      trackId: venueRef.current,
      name: `Driver_${Math.floor(Math.random() * 900 + 100)}`,
      kartId: chosenKart,
      netemRttMs: netemEnabled ? 150 : 0,
      netemLossPct: netemEnabled ? 2 : 0,
      onWelcome: (w) => {
        if (w.trackId !== venueRef.current) {
          setVenue(w.trackId);
          rebuildVenueWorld(w.trackId);
        }
        spawnLocalKart(w.kartId, w.spawnPos, w.spawnYawRad);
      },
      onReconcile: (ackSeq, mine) => {
        predRef.current?.reconcile(ackSeq, mine);
      },
    });
  }, [netemEnabled, rebuildVenueWorld, roomInput, spawnLocalKart]);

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

    const unlockAudio = () => audioRef.current.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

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
    renderer.toneMappingExposure = 1.06;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.environment = buildProceduralEnvMap(renderer);
    sceneRef.current = scene;

    const particles = new KartParticleSystem(scene);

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

      // Re-init world after WASM ready
      rebuildVenueWorld(venueRef.current);
      spawnLocalKart(kartIdRef.current);
      setReady(true);

      let prevTime = performance.now();
      let accumulator = 0;
      let netAccumulator = 0;
      let frameCount = 0;
      let fpsAccum = 0;
      let hudAccum = 0;
      let prevLapNumber = 1;

      let prevPose: { pos: Vec3; rot: Quat } = worldRef.current!.getKartPose(LOCAL_KART_ID)!;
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
        if (actions.toggleTelemetry) setF3Visible((v) => !v);
        if (actions.resetKart && !netRef.current.stats.connected) spawnLocalKart(kartIdRef.current);
        if (actions.cycleCamera) handleCycleCamera();

        const kw = worldRef.current!;
        const isOnline = netRef.current.stats.connected && predRef.current !== null;

        if (isOnline) {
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

        // Update Lap Timing & 20 Hz Sampled-State Ghost on Sunrise Circuit
        let ghostSamplePos: Vec3 | null = null;
        if (venueRef.current === 'sunrise-circuit' && tel) {
          const timer = lapTimerRef.current;
          timer.update(pInterp.x, pInterp.z, frameDt, (lapMs, valid) => {
            if (valid) {
              const finalized = ghostRecRef.current.finalize(
                SUNRISE_CIRCUIT.def.id,
                kartIdRef.current,
                lapMs
              );
              if (finalized) {
                const curBest = ghostPlayerRef.current.getRecording();
                if (!curBest || finalized.lapTimeMs < curBest.lapTimeMs) {
                  saveGhost(finalized);
                  ghostPlayerRef.current.setRecording(finalized);
                  if (!ghostRigRef.current) {
                    const gRig = createKartVisualRig(cfg, 0, { isGhost: true });
                    gRig.setHeadVisible(true);
                    scene.add(gRig.root);
                    ghostRigRef.current = gRig;
                  }
                }
              }
            }
          });

          if (timer.state.lapNumber !== prevLapNumber) {
            prevLapNumber = timer.state.lapNumber;
            ghostRecRef.current.startNewLap();
          }

          ghostRecRef.current.sample(
            timer.state.currentLapMs,
            { x: pInterp.x, y: pInterp.y, z: pInterp.z },
            { x: qInterp.x, y: qInterp.y, z: qInterp.z, w: qInterp.w },
            (tel.steerAngleDeg * Math.PI) / 180,
            tel.speedMps
          );

          const gFrame = ghostPlayerRef.current.sampleAt(timer.state.currentLapMs);
          if (gFrame && ghostRigRef.current) {
            ghostRigRef.current.root.visible = true;
            ghostRigRef.current.root.position.set(gFrame.pos.x, gFrame.pos.y, gFrame.pos.z);
            ghostRigRef.current.root.quaternion.set(
              gFrame.rot.x,
              gFrame.rot.y,
              gFrame.rot.z,
              gFrame.rot.w
            );
            ghostSamplePos = gFrame.pos;
          } else if (ghostRigRef.current) {
            ghostRigRef.current.root.visible = false;
          }
        }

        if (rig && tel) {
          rig.root.position.copy(pInterp);
          rig.root.quaternion.copy(qInterp);
          const timerState = lapTimerRef.current.state;
          const deltaMs = timerState.liveDeltaMs;
          rig.updateFromTelemetry(tel, cfg, {
            lapText: `L${timerState.lapNumber} ${formatLapTimeMs(timerState.currentLapMs)}`,
            deltaText:
              deltaMs === null
                ? '--.---'
                : `${deltaMs <= 0 ? '' : '+'}${(deltaMs / 1000).toFixed(2)}`,
            deltaPositive: (deltaMs ?? 0) > 0,
          });

          trackHandleRef.current?.updateSunTarget(pInterp.x, pInterp.z);
          particles.update(frameDt, pInterp, qInterp, tel, rig.wheelLocalOffsets);
          audioRef.current.update(tel, cfg, latestInput.throttle);

          const mode = cameraModeRef.current;
          if (mode === 'driver') {
            const comfort = comfortModeRef.current;
            const swayX = comfort ? 0 : THREE.MathUtils.clamp(-tel.latG * 0.025, -0.04, 0.04);
            const pitchZ = comfort ? 0 : THREE.MathUtils.clamp(tel.lonG * 0.02, -0.03, 0.03);

            // Kerb rumble vertical micro-jitter
            let kerbJitter = 0;
            if (!comfort && tel.speedKmh > 15) {
              if (tel.wheels.some((w) => w.contact && (w.surface === 'kerb' || w.surface === 'gravel'))) {
                kerbJitter = Math.sin(now * 0.075) * 0.0055;
              }
            }

            const eyeLocal = new THREE.Vector3(swayX, 0.46 + kerbJitter, 0.11 + pitchZ);
            eyeLocal.applyQuaternion(qInterp).add(pInterp);

            const lookBack = inputCtrl.isLookingBack();
            const lookYaw = lookBack ? Math.PI : inputCtrl.getLookYawRad();
            const lookDir = new THREE.Vector3(Math.sin(lookYaw) * 4.5, 0.34, -Math.cos(lookYaw) * 4.5);
            const lookLocal = lookDir.applyQuaternion(qInterp).add(pInterp);

            camera.position.copy(eyeLocal);
            const leanAngle = comfort ? 0 : THREE.MathUtils.clamp(tel.latG * 0.035, -0.06, 0.06);
            camera.up
              .set(Math.sin(leanAngle), Math.cos(leanAngle), 0)
              .applyQuaternion(qInterp);
            camera.lookAt(lookLocal);

            const targetFov = comfort ? 90 : 90 + Math.min(12, tel.speedKmh * 0.09);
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

        const remotePositions: Vec3[] = [];
        if (isOnline) {
          const remotes = netRef.current.sampleRemotes();
          const activeIds = new Set<string>();
          for (const rk of remotes) {
            activeIds.add(rk.id);
            remotePositions.push(rk.pos);
            let entry = remoteRigsRef.current.get(rk.id);
            if (!entry || entry.kartId !== rk.kartId) {
              if (entry) scene.remove(entry.rig.root);
              const rCfg = KART_CONFIGS[rk.kartId];
              const newRig = createKartVisualRig(rCfg, 1, { raceNumber: '11' });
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
          setPlayerPosState({ x: pInterp.x, y: pInterp.y, z: pInterp.z });
          setGhostPosState(ghostSamplePos);
          setRemotePosList(remotePositions);
          setLapTimingState({ ...lapTimerRef.current.state });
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
    const audioInst = audioRef.current;
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      inputCtrl.detach();
      netInst.disconnect();
      audioInst.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [handleCycleCamera, rebuildVenueWorld, spawnLocalKart]);

  const cfg = KART_CONFIGS[kartId];

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
      <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />
      <HelmetVisor
        visible={ready && cameraMode === 'driver'}
        comfortVignette={comfortMode}
        speedKmh={telemetry?.speedKmh ?? 0}
      />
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
            zIndex: 50,
          }}
        >
          Initializing Rapier WASM &amp; Sunrise Circuit…
        </div>
      )}
      <CockpitHud
        venue={venue}
        track={SUNRISE_CIRCUIT}
        playerPos={playerPosState}
        ghostPos={ghostPosState}
        remotePositions={remotePosList}
        lapTiming={lapTimingState}
        f3Visible={f3Visible}
        kartId={kartId}
        cameraMode={cameraMode}
        fps={fps}
        telemetry={telemetry}
        input={liveInput}
        netStats={netStats}
        reconcileMetrics={reconcileMetrics}
        netemEnabled={netemEnabled}
        touchEnabled={touchEnabled}
        racingLineEnabled={racingLineEnabled}
        audioMuted={audioMuted}
        comfortMode={comfortMode}
        roomInput={roomInput}
        onChangeRoomInput={setRoomInput}
        onToggleNetem={() => setNetemEnabled((v) => !v)}
        onToggleTouch={() => setTouchEnabled((v) => !v)}
        onToggleF3={() => setF3Visible((v) => !v)}
        onToggleRacingLine={handleToggleRacingLine}
        onToggleMute={handleToggleMute}
        onToggleComfort={handleToggleComfort}
        onSelectVenue={handleSelectVenue}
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
