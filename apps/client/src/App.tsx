import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  AiKartDriver,
  CHAMPIONSHIP_TRACK_ORDER,
  FIXED_DT,
  GhostPlayer,
  GhostRecorder,
  KART_CONFIGS,
  KartWorld,
  PredictionEngine,
  RaceLapTimer,
  SUNRISE_CIRCUIT,
  formatLapTimeMs,
  getTrackById,
  initPhysics,
  rankRacers,
  type AiDifficulty,
  type AiKartPerception,
  type CompiledTrack,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
  type KartTuning,
  type LapTimingState,
  type Quat,
  type RaceResultRow,
  type ReconciliationMetrics,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type TrackId,
  type Vec3,
  type WeatherCondition,
} from '@apex/shared';
import { KartAudioEngine } from './audio/kartAudio.js';
import { controls } from './input/controls.js';
import { GestureVisionBridge } from './input/gesture.js';
import { InputController } from './input/keyboard.js';
import { CvCalibrationModal } from './ui/CvCalibrationModal.js';
import { CvOverlay } from './ui/CvOverlay.js';
import type { MinimapRacerMarker } from './ui/Minimap.js';
import { GameNetClient, type NetStats } from './net/clientNet.js';
import { buildProceduralEnvMap } from './render/envMap.js';
import { DynamicReflectionProbe } from './render/dynamicReflections.js';
import { createKartVisualRig, type KartVisualRig } from './render/kartMesh.js';
import { KartParticleSystem } from './render/particles.js';
import { CinematicPostPipeline, type HeatEmitterSample } from './render/postFx.js';
import { buildProvingGround, provingGroundSurfaceQuery } from './render/provingGround.js';
import { buildTrackScene, type TrackSceneHandle } from './render/trackScene.js';
import {
  loadSavedGhost,
  loadSavedTuning,
  saveGhost,
  saveTuning,
} from './storage/localRecords.js';
import {
  CockpitHud,
  type CameraMode,
  type QualityPreset,
  type VenueMode,
} from './ui/CockpitHud.js';
import { HelmetVisor } from './ui/HelmetVisor.js';
import {
  HubOverlay,
  type ChampionshipState,
  type HubTab,
} from './ui/HubOverlay.js';
import { TouchControls, type TouchInputState } from './ui/TouchControls.js';

const LOCAL_KART_ID = 'player';
const ZERO_INPUT: KartInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
  nitro: false,
};

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]!;
  }
  return out;
}

interface AiRacerEntry {
  id: string;
  name: string;
  kartId: KartClassId;
  driver: AiKartDriver;
  rig: KartVisualRig;
  timer: RaceLapTimer;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export const App: React.FC = () => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const urlRoomParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('room') : null;

  const [ready, setReady] = useState(false);
  const [hubTab, setHubTab] = useState<HubTab | null>(() =>
    urlRoomParam ? 'multiplayer' : null
  );
  const [venue, setVenue] = useState<VenueMode>('quick-race');
  const [selectedTrackId, setSelectedTrackId] = useState<TrackId>('sunrise-circuit');
  const [weather, setWeather] = useState<WeatherCondition>('dry');
  const [targetLaps, setTargetLaps] = useState<number>(3);
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>('hard');

  const [kartId, setKartId] = useState<KartClassId>('rookie-rental');
  const [liveryIdx, setLiveryIdx] = useState<number>(0);
  const [tuning, setTuning] = useState<KartTuning>(() => loadSavedTuning('rookie-rental'));

  const [quality, setQuality] = useState<QualityPreset>(() =>
    isCoarsePointer() ? 'medium' : 'high'
  );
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
  const [cvEnabled, setCvEnabled] = useState(false);
  const [cvInitializing, setCvInitializing] = useState(false);
  const [cvError, setCvError] = useState<string | null>(null);
  const [cvCalibOpen, setCvCalibOpen] = useState(false);
  const [autoAccel, setAutoAccel] = useState(false);
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem('apex_driver_name') ?? '';
    } catch {
      return '';
    }
  });
  const [roomInput, setRoomInput] = useState(() =>
    (urlRoomParam || '').toUpperCase().slice(0, 6)
  );
  const [mpBusy, setMpBusy] = useState(false);
  const [roomState, setRoomState] = useState<ServerRoomStateMsg | null>(null);
  const [raceResults, setRaceResults] = useState<RaceResultRow[] | null>(null);
  const [championship, setChampionship] = useState<ChampionshipState>({
    active: false,
    roundIndex: 0,
    pointsByName: {},
  });

  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [steerSensitivity, setSteerSensitivity] = useState<number>(1.0);
  const [steerDeadzone, setSteerDeadzone] = useState<number>(0.04);
  const [autoShift, setAutoShift] = useState<boolean>(true);

  const [playerPosState, setPlayerPosState] = useState<Vec3>({ x: 0, y: 0, z: 0 });
  const [ghostPosState, setGhostPosState] = useState<Vec3 | null>(null);
  const [remotePosList, setRemotePosList] = useState<Vec3[]>([]);
  const [remoteMarkerList, setRemoteMarkerList] = useState<MinimapRacerMarker[]>([]);
  const [racePos, setRacePos] = useState(4);
  const [totalRacers, setTotalRacers] = useState(4);
  const [countdownText, setCountdownText] = useState<string | null>(null);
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
  const trackIdRef = useRef<TrackId>(selectedTrackId);
  const weatherRef = useRef<WeatherCondition>(weather);
  const targetLapsRef = useRef<number>(targetLaps);
  const kartIdRef = useRef<KartClassId>(kartId);
  const liveryIdxRef = useRef<number>(liveryIdx);
  const tuningRef = useRef<KartTuning>(tuning);
  const aiDiffRef = useRef<AiDifficulty>(aiDifficulty);
  const qualityRef = useRef<QualityPreset>(quality);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const comfortModeRef = useRef<boolean>(comfortMode);
  const racingLineRef = useRef<boolean>(racingLineEnabled);
  const championshipRef = useRef<ChampionshipState>(championship);
  const playerNameRef = useRef<string>(playerName);
  const steerSensRef = useRef<number>(steerSensitivity);
  const steerDeadRef = useRef<number>(steerDeadzone);
  const autoShiftRef = useRef<boolean>(autoShift);
  const hubTabRef = useRef<HubTab | null>(hubTab);
  const roomStateRef = useRef<ServerRoomStateMsg | null>(null);

  useEffect(() => {
    hubTabRef.current = hubTab;
  }, [hubTab]);

  const worldRef = useRef<KartWorld | null>(null);
  const predRef = useRef<PredictionEngine | null>(null);
  const netRef = useRef<GameNetClient>(new GameNetClient());
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const dynReflectRef = useRef<DynamicReflectionProbe | null>(null);
  const postFxRef = useRef<CinematicPostPipeline | null>(null);
  const particlesRef = useRef<KartParticleSystem | null>(null);
  const inputCtrlRef = useRef<InputController | null>(null);
  const rigRef = useRef<KartVisualRig | null>(null);
  const ghostRigRef = useRef<KartVisualRig | null>(null);
  const aiRacersRef = useRef<AiRacerEntry[]>([]);
  const trackHandleRef = useRef<TrackSceneHandle | null>(null);
  const provingGroupRef = useRef<THREE.Group | null>(null);
  const audioRef = useRef<KartAudioEngine>(new KartAudioEngine());
  const cvBridgeRef = useRef<GestureVisionBridge>(new GestureVisionBridge());
  const lapTimerRef = useRef<RaceLapTimer>(new RaceLapTimer(SUNRISE_CIRCUIT));
  const ghostRecRef = useRef<GhostRecorder>(new GhostRecorder());
  const ghostPlayerRef = useRef<GhostPlayer>(new GhostPlayer());

  const raceStartElapsedRef = useRef<number>(0);
  const raceStartedRef = useRef<boolean>(true);
  const offlineRaceElapsedMsRef = useRef<number>(0);
  const offlineFinishedRef = useRef<boolean>(false);

  const remoteRigsRef = useRef<
    Map<
      string,
      { rig: KartVisualRig; kartId: KartClassId; spin: number; timer: RaceLapTimer; trackId: string }
    >
  >(new Map());
  const touchStateRef = useRef<TouchInputState>({
    steer: 0,
    throttle: 0,
    brake: 0,
    shiftUp: false,
    shiftDown: false,
  });
  const netSeqRef = useRef(0);
  const trimeshCacheRef = useRef<Map<TrackId, { vertices: Float32Array; indices: Uint32Array }>>(
    new Map()
  );

  const getCompiledTrack = useCallback((): CompiledTrack => {
    return getTrackById(trackIdRef.current);
  }, []);

  const rebuildVenueWorld = useCallback(
    (targetVenue: VenueMode, nextTrackId: TrackId = trackIdRef.current, nextWeather: WeatherCondition = weatherRef.current) => {
      const scene = sceneRef.current;
      if (!scene) return;

      if (trackHandleRef.current) {
        trackHandleRef.current.dispose();
        trackHandleRef.current = null;
      }
      if (provingGroupRef.current) {
        scene.remove(provingGroupRef.current);
        provingGroupRef.current = null;
      }

      trackIdRef.current = nextTrackId;
      weatherRef.current = nextWeather;
      const track = getTrackById(nextTrackId);

      let kw: KartWorld;
      if (targetVenue !== 'proving-ground') {
        kw = new KartWorld(
          (x, y, z) => track.projectPoint(x, z, y).surface,
          (x, y, z) => track.sampleGround(x, y, z)
        );
        kw.setWeather(nextWeather);
        let mesh = trimeshCacheRef.current.get(nextTrackId);
        if (!mesh) {
          mesh = track.buildBarrierTrimesh();
          trimeshCacheRef.current.set(nextTrackId, mesh);
        }
        kw.addStaticTrimesh(mesh.vertices, mesh.indices, 'asphalt', 0.22, 0.08);
        const th = buildTrackScene(scene, track, {
          weather: nextWeather,
          camera: cameraRef.current ?? undefined,
          csmEnabled: qualityRef.current === 'high',
        });
        th.setRacingLineVisible(racingLineRef.current);
        trackHandleRef.current = th;
        particlesRef.current?.setSunDirection(th.sunDir);
        rigRef.current?.bindCsm(th.csm);
        for (const ai of aiRacersRef.current) ai.rig.bindCsm(th.csm);
        for (const [, r] of remoteRigsRef.current) r.rig.bindCsm(th.csm);
      } else {
        kw = new KartWorld(provingGroundSurfaceQuery);
        kw.setWeather(nextWeather);
        kw.addStaticBox({ x: 500, y: 0.5, z: 500 }, { x: 0, y: -0.5, z: 0 }, 'asphalt', 0.15, 0.35);
        const pg = buildProvingGround(scene);
        provingGroupRef.current = pg.group;
      }

      lapTimerRef.current = new RaceLapTimer(track);
      worldRef.current = kw;
      venueRef.current = targetVenue;
    },
    []
  );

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
      for (const ai of aiRacersRef.current) {
        scene.remove(ai.rig.root);
        kw.removeKart(ai.id);
      }
      aiRacersRef.current = [];

      kw.removeKart(LOCAL_KART_ID);

      const track = getTrackById(trackIdRef.current);
      const cfg = KART_CONFIGS[nextKartId];
      const isQuickRace = venueRef.current === 'quick-race' && !netRef.current.stats.connected;
      let spawnPos = overridePos;
      let spawnYaw = overrideYaw ?? 0;

      if (!spawnPos) {
        if (venueRef.current !== 'proving-ground') {
          const grid = track.getGridPose(isQuickRace ? 3 : 0);
          spawnPos = { x: grid.pos.x, y: grid.pos.y + cfg.cogHeightM + 0.02, z: grid.pos.z };
          spawnYaw = grid.yawRad;
        } else {
          spawnPos = { x: 0, y: cfg.cogHeightM, z: 10 };
          spawnYaw = 0;
        }
      }

      const activeTuning = tuningRef.current;
      kw.addKart({
        id: LOCAL_KART_ID,
        kartId: nextKartId,
        tuning: activeTuning,
        pos: spawnPos,
        yawRad: spawnYaw,
      });

      const rig = createKartVisualRig(cfg, liveryIdxRef.current, { raceNumber: '07' });
      rig.setHeadVisible(cameraModeRef.current !== 'driver');
      rig.bindCsm(trackHandleRef.current?.csm ?? null);
      if (dynReflectRef.current) {
        rig.setDynamicEnvMap(dynReflectRef.current.texture);
      }
      scene.add(rig.root);
      rigRef.current = rig;
      kartIdRef.current = nextKartId;

      const pred = new PredictionEngine(kw, LOCAL_KART_ID);
      predRef.current = pred;
      netSeqRef.current = 0;

      lapTimerRef.current = new RaceLapTimer(track);
      if (venueRef.current !== 'proving-ground') {
        lapTimerRef.current.update(spawnPos.x, spawnPos.z, 0, undefined, spawnPos.y);
      }
      if (netRef.current.stats.connected) {
        for (const [, entry] of remoteRigsRef.current) {
          scene.remove(entry.rig.root);
        }
        remoteRigsRef.current.clear();
      }
      ghostRecRef.current.startNewLap();
      offlineRaceElapsedMsRef.current = 0;
      offlineFinishedRef.current = false;
      setRaceResults(null);

      if (isQuickRace) {
        const rivalSpecs = [
          { name: 'M. Rossi', kartId: nextKartId, livery: 1, num: '11' },
          { name: 'K. Tanaka', kartId: nextKartId, livery: 2, num: '24' },
          {
            name: 'L. Weber',
            kartId: nextKartId === 'pro-shifter-kz' ? 'junior-sprint' : nextKartId,
            livery: 0,
            num: '99',
          },
        ] as const;
        rivalSpecs.forEach((rv, idx) => {
          const rCfg = KART_CONFIGS[rv.kartId];
          const gp = track.getGridPose(idx);
          const aiId = `ai_${idx + 1}`;
          kw.addKart({
            id: aiId,
            kartId: rv.kartId,
            pos: { x: gp.pos.x, y: gp.pos.y + rCfg.cogHeightM + 0.02, z: gp.pos.z },
            yawRad: gp.yawRad,
          });
          const aiRig = createKartVisualRig(rCfg, rv.livery, { raceNumber: rv.num });
          aiRig.setHeadVisible(true);
          aiRig.setNameplate(rv.name, '#f97316');
          aiRig.bindCsm(trackHandleRef.current?.csm ?? null);
          scene.add(aiRig.root);
          const aiTimer = new RaceLapTimer(track);
          aiTimer.update(gp.pos.x, gp.pos.z, 0, undefined, gp.pos.y);
          aiRacersRef.current.push({
            id: aiId,
            name: rv.name,
            kartId: rv.kartId,
            driver: new AiKartDriver(aiDiffRef.current, idx),
            rig: aiRig,
            timer: aiTimer,
            finished: false,
            finishTimeMs: null,
            bestLapMs: null,
          });
        });

        raceStartElapsedRef.current = 0;
        raceStartedRef.current = false;
        setTotalRacers(4);
        setRacePos(4);
        setCountdownText('LIGHTS');
        trackHandleRef.current?.setStartLights(1, false);
      } else {
        raceStartedRef.current = true;
        setTotalRacers(1);
        setRacePos(1);
        setCountdownText(null);
        trackHandleRef.current?.setStartLights(0, true);

        if (venueRef.current === 'time-trial') {
          const savedGhost = loadSavedGhost(track.def.id, nextKartId);
          ghostPlayerRef.current.setRecording(savedGhost);
          if (savedGhost) {
            const gRig = createKartVisualRig(cfg, 0, { isGhost: true });
            gRig.setHeadVisible(true);
            scene.add(gRig.root);
            ghostRigRef.current = gRig;
          }
        } else {
          ghostPlayerRef.current.setRecording(null);
        }
      }
    },
    []
  );

  const handleStartRaceSession = useCallback(
    (opts: {
      venue: VenueMode;
      trackId: TrackId;
      weather: WeatherCondition;
      laps: number;
      aiDifficulty: AiDifficulty;
      kartId: KartClassId;
      startChampionship?: boolean;
    }) => {
      if (netRef.current.stats.connected) return;
      const champState: ChampionshipState = opts.startChampionship
        ? { active: true, roundIndex: 0, pointsByName: {} }
        : { active: false, roundIndex: 0, pointsByName: {} };
      setChampionship(champState);
      championshipRef.current = champState;

      setVenue(opts.venue);
      setSelectedTrackId(opts.trackId);
      setWeather(opts.weather);
      setTargetLaps(opts.laps);
      targetLapsRef.current = opts.laps;
      setAiDifficulty(opts.aiDifficulty);
      aiDiffRef.current = opts.aiDifficulty;

      rebuildVenueWorld(opts.venue, opts.trackId, opts.weather);
      spawnLocalKart(opts.kartId);
    },
    [rebuildVenueWorld, spawnLocalKart]
  );

  const handleAdvanceChampionship = useCallback(() => {
    const nextRound = championshipRef.current.roundIndex + 1;
    if (nextRound >= CHAMPIONSHIP_TRACK_ORDER.length) return;
    const nextTrack = CHAMPIONSHIP_TRACK_ORDER[nextRound]!;
    const updated: ChampionshipState = { ...championshipRef.current, roundIndex: nextRound };
    setChampionship(updated);
    championshipRef.current = updated;
    setSelectedTrackId(nextTrack);
    rebuildVenueWorld('quick-race', nextTrack, weatherRef.current);
    spawnLocalKart(kartIdRef.current);
  }, [rebuildVenueWorld, spawnLocalKart]);

  const handleSelectVenue = useCallback(
    (nextVenue: VenueMode) => {
      if (netRef.current.stats.connected) return;
      setVenue(nextVenue);
      venueRef.current = nextVenue;
      rebuildVenueWorld(nextVenue, trackIdRef.current, weatherRef.current);
      spawnLocalKart(kartIdRef.current);
    },
    [rebuildVenueWorld, spawnLocalKart]
  );

  const handleSelectAiDifficulty = useCallback(
    (d: AiDifficulty) => {
      setAiDifficulty(d);
      aiDiffRef.current = d;
      if (venueRef.current === 'quick-race') {
        spawnLocalKart(kartIdRef.current);
      }
    },
    [spawnLocalKart]
  );

  const handleSelectKart = useCallback(
    (nextId: KartClassId, nextLiveryIdx = 0) => {
      if (netRef.current.stats.connected) {
        netRef.current.sendLobbyUpdate({ kartId: nextId });
        return;
      }
      const nextTuning = loadSavedTuning(nextId);
      setKartId(nextId);
      kartIdRef.current = nextId;
      setLiveryIdx(nextLiveryIdx);
      liveryIdxRef.current = nextLiveryIdx;
      setTuning(nextTuning);
      tuningRef.current = nextTuning;
      spawnLocalKart(nextId);
    },
    [spawnLocalKart]
  );

  const handleChangeTuning = useCallback((next: KartTuning) => {
    setTuning(next);
    tuningRef.current = next;
    saveTuning(kartIdRef.current, next);
    worldRef.current?.updateKartTuning(LOCAL_KART_ID, next);
  }, []);

  const handleResetTuning = useCallback(() => {
    const defaults = { ...KART_CONFIGS[kartIdRef.current].defaultTuning };
    handleChangeTuning(defaults);
  }, [handleChangeTuning]);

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

  const handleToggleQuality = useCallback(() => {
    setQuality((prev) => {
      const next = prev === 'high' ? 'medium' : 'high';
      qualityRef.current = next;
      return next;
    });
  }, []);

  const connectOnlineRoom = useCallback(
    (opts: {
      intent: 'create' | 'join';
      roomId: string;
      trackId: RoomTrackId;
      initialSettings?: Partial<RoomSettings>;
      kartId: KartClassId;
      lobbyMode: boolean;
    }) => {
      audioRef.current.unlock();
      setMpBusy(true);
      const wsOverride = (import.meta.env.VITE_WS_URL as string | undefined) || undefined;

      netRef.current.connect({
        url: wsOverride,
        intent: opts.intent,
        roomId: opts.roomId,
        trackId: opts.trackId,
        initialSettings: opts.initialSettings,
        name: playerNameRef.current.trim() || 'Driver',
        kartId: opts.kartId,
        lobbyMode: opts.lobbyMode,
        netemRttMs: netemEnabled ? 150 : 0,
        netemLossPct: netemEnabled ? 2 : 0,
        onWelcome: (w) => {
          setMpBusy(false);
          const targetVenue: VenueMode =
            w.trackId === 'proving-ground' ? 'proving-ground' : 'quick-race';
          const nextTrack: TrackId =
            w.trackId === 'proving-ground' ? 'sunrise-circuit' : (w.trackId as TrackId);
          setVenue(targetVenue);
          setSelectedTrackId(nextTrack);
          setWeather(w.settings.weather);
          setTargetLaps(w.settings.laps);
          targetLapsRef.current = w.settings.laps;
          setKartId(w.kartId);
          kartIdRef.current = w.kartId;
          rebuildVenueWorld(targetVenue, nextTrack, w.settings.weather);
          spawnLocalKart(w.kartId, w.spawnPos, w.spawnYawRad);
          if (w.phase === 'countdown') {
            raceStartedRef.current = false;
            setHubTab(null);
            setCountdownText('3');
            trackHandleRef.current?.setStartLights(5, false);
          } else if (w.phase === 'racing') {
            raceStartedRef.current = true;
            setHubTab(null);
          }
          setNetStats({ ...netRef.current.stats });
        },
        onRoomState: (rs) => {
          roomStateRef.current = rs;
          setRoomState(rs);
          setNetStats({ ...netRef.current.stats });
          if (rs.phase === 'countdown' || rs.phase === 'racing') {
            setHubTab(null);
          }
          if (rs.phase === 'results' && rs.results.length > 0) {
            setRaceResults(rs.results);
          } else if (rs.phase === 'lobby' || rs.phase === 'countdown') {
            setRaceResults(null);
          }
        },
        onSnapshotMeta: (phase, countdownSec) => {
          if (phase === 'countdown') {
            setHubTab(null);
            raceStartedRef.current = false;
            const c = Math.max(1, countdownSec);
            setCountdownText(`${c}`);
            trackHandleRef.current?.setStartLights(6 - c, false);
          } else if (phase === 'racing' && !raceStartedRef.current) {
            setHubTab(null);
            raceStartedRef.current = true;
            setCountdownText('GO!');
            trackHandleRef.current?.setStartLights(0, true);
            setTimeout(() => setCountdownText(null), 700);
          }
        },
        onReconcile: (ackSeq, mine) => {
          predRef.current?.reconcile(ackSeq, mine);
        },
        onError: () => {
          setMpBusy(false);
          setNetStats({ ...netRef.current.stats });
        },
      });
    },
    [netemEnabled, rebuildVenueWorld, spawnLocalKart]
  );

  const handleConnectOnline = useCallback(() => {
    connectOnlineRoom({
      intent: roomInput ? 'join' : 'create',
      roomId: (roomInput || makeRoomCode()).toUpperCase(),
      trackId: venueRef.current === 'proving-ground' ? 'proving-ground' : trackIdRef.current,
      kartId: kartIdRef.current,
      lobbyMode: false,
    });
  }, [connectOnlineRoom, roomInput]);

  const handleCreateLobbyRoom = useCallback(
    (opts: { trackId: TrackId; laps: number; weather: WeatherCondition; kartId: KartClassId }) => {
      const code = makeRoomCode();
      setRoomInput(code);
      setKartId(opts.kartId);
      kartIdRef.current = opts.kartId;
      connectOnlineRoom({
        intent: 'create',
        roomId: code,
        trackId: opts.trackId,
        initialSettings: { trackId: opts.trackId, laps: opts.laps, weather: opts.weather },
        kartId: opts.kartId,
        lobbyMode: true,
      });
    },
    [connectOnlineRoom]
  );

  const handleJoinLobbyRoom = useCallback(
    (opts: { kartId: KartClassId }) => {
      const code = roomInput.trim().toUpperCase();
      setKartId(opts.kartId);
      kartIdRef.current = opts.kartId;
      connectOnlineRoom({
        intent: 'join',
        roomId: code,
        trackId: trackIdRef.current,
        kartId: opts.kartId,
        lobbyMode: true,
      });
    },
    [connectOnlineRoom, roomInput]
  );

  const handleDisconnectOnline = useCallback(() => {
    netRef.current.disconnect();
    setMpBusy(false);
    roomStateRef.current = null;
    setRoomState(null);
    setRaceResults(null);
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
    inputCtrl.setCalibration(steerSensRef.current, steerDeadRef.current);
    inputCtrlRef.current = inputCtrl;

    const unlockAudio = () => audioRef.current.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    const host = canvasHostRef.current!;
    const renderer = new THREE.WebGLRenderer({
      antialias: (window.devicePixelRatio || 1) <= 1.25,
      powerPreference: 'high-performance',
    });
    const gl = renderer.getContext();
    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const glName = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) ?? '') : '';
    const isSoftwareWebGL = /swiftshader|llvmpipe|software/i.test(glName);

    renderer.setPixelRatio(isSoftwareWebGL ? 1 : Math.min(window.devicePixelRatio || 1, 1.25));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = qualityRef.current === 'high' && !isSoftwareWebGL;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.environment = buildProceduralEnvMap(renderer);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      86,
      host.clientWidth / Math.max(1, host.clientHeight),
      0.04,
      650
    );
    cameraRef.current = camera;

    const particles = new KartParticleSystem(scene);
    particlesRef.current = particles;

    let dynReflect: DynamicReflectionProbe | null = null;
    let postFx: CinematicPostPipeline | null = null;
    try {
      dynReflect = new DynamicReflectionProbe(isSoftwareWebGL ? 64 : 128);
      dynReflectRef.current = dynReflect;
      postFx = new CinematicPostPipeline(
        host.clientWidth,
        host.clientHeight,
        renderer.getPixelRatio()
      );
      postFxRef.current = postFx;
    } catch {
      dynReflect = null;
      postFx = null;
    }

    const onResize = () => {
      if (!host) return;
      const w = host.clientWidth;
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      postFxRef.current?.setSize(w, h, renderer.getPixelRatio());
      trackHandleRef.current?.csm?.updateFrustums();
    };
    window.addEventListener('resize', onResize);

    let orbitAngle = 0.65;
    let lastCountdownShown: string | null = null;
    const setCountdownSafe = (txt: string | null) => {
      if (lastCountdownShown !== txt) {
        lastCountdownShown = txt;
        setCountdownText(txt);
      }
    };

    (async () => {
      await initPhysics();
      if (disposed) return;

      rebuildVenueWorld(venueRef.current, trackIdRef.current, weatherRef.current);
      spawnLocalKart(kartIdRef.current);
      setReady(true);

      let prevTime = performance.now();
      let accumulator = 0;
      let netAccumulator = 0;
      let stateEmitAccum = 0;
      let frameCount = 0;
      let wallFpsAccum = 0;
      let hudAccum = 0;
      let prevLapNumber = 1;
      let autoShiftCooldownS = 0;
      let lowFpsStrikes = 0;
      let shadowsForcedOff = isSoftwareWebGL;
      let currentTrueFps = 60;

      const applySmartAutoShift = (
        sampled: KartInput,
        telBefore: KartTelemetry | null | undefined,
        dtStep: number
      ): KartInput => {
        if (!autoShiftRef.current || !telBefore) return sampled;
        const activeCfg = KART_CONFIGS[kartIdRef.current];
        if (activeCfg.drivetrainType !== 'sequential') return sampled;
        if (autoShiftCooldownS > 0) {
          autoShiftCooldownS = Math.max(0, autoShiftCooldownS - dtStep);
        }
        if (sampled.shiftUp || sampled.shiftDown || autoShiftCooldownS > 0) return sampled;

        const rearSlip = Math.max(
          Math.abs(telBefore.wheels[2].slipRatio),
          Math.abs(telBefore.wheels[3].slipRatio)
        );
        if (
          sampled.throttle > 0.5 &&
          rearSlip < 0.28 &&
          telBefore.speedKmh >= telBefore.gear * 20 &&
          telBefore.rpm >= activeCfg.redlineRpm * 0.90 &&
          telBefore.gear < activeCfg.gearRatios.length
        ) {
          autoShiftCooldownS = 0.25;
          return { ...sampled, shiftUp: true };
        }
        if (
          telBefore.gear > 1 &&
          telBefore.rpm < activeCfg.redlineRpm * 0.50 &&
          (sampled.brake > 0.25 || telBefore.speedKmh < telBefore.gear * 13)
        ) {
          autoShiftCooldownS = 0.25;
          return { ...sampled, shiftDown: true };
        }
        return sampled;
      };

      let prevPose: { pos: Vec3; rot: Quat; linvel: Vec3; angvel: Vec3 } = worldRef.current!.getKartPose(LOCAL_KART_ID)!;
      let currPose: { pos: Vec3; rot: Quat; linvel: Vec3; angvel: Vec3 } = prevPose;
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
        if (actions.horn) audioRef.current.triggerHorn();

        const isOnline = netRef.current.stats.connected && predRef.current !== null;
        const clientAuth = Boolean(netRef.current.welcome?.authoritativeLocal);
        const pausedOffline = !isOnline && hubTabRef.current !== null;

        // Offline 5-Light Quick Race Start Countdown
        if (!isOnline && !pausedOffline && !raceStartedRef.current) {
          raceStartElapsedRef.current += frameDt;
          const t = raceStartElapsedRef.current;
          const lights = Math.min(5, Math.floor(t / 0.28) + 1);
          if (t < 1.45) {
            trackHandleRef.current?.setStartLights(lights, false);
            setCountdownSafe(`${Math.min(3, Math.max(1, Math.ceil((1.45 - t) * 2.1)))}`);
          } else {
            raceStartedRef.current = true;
            trackHandleRef.current?.setStartLights(0, true);
            setCountdownSafe('GO!');
            setTimeout(() => setCountdownSafe(null), 700);
          }
        } else if (!isOnline && lastCountdownShown !== null && lastCountdownShown !== 'GO!') {
          setCountdownSafe(null);
        }

        const kw = worldRef.current!;
        const activeTrack = getCompiledTrack();

        if (isOnline && clientAuth) {
          const mpPhase =
            netRef.current.roomState?.phase ?? netRef.current.welcome?.phase ?? 'lobby';
          const inActiveMatch = mpPhase === 'countdown' || mpPhase === 'racing' || raceStartedRef.current;
          if (inActiveMatch) {
            accumulator = Math.min(accumulator + frameDt, FIXED_DT * 6);
            while (accumulator >= FIXED_DT) {
              const telBefore = kw.getKartTelemetry(LOCAL_KART_ID);
              const sampled = applySmartAutoShift(
                inputCtrl.sample(FIXED_DT, telBefore?.speedMps ?? 0, touchStateRef.current),
                telBefore,
                FIXED_DT
              );
              latestInput = raceStartedRef.current
                ? sampled
                : { throttle: 0, brake: 0.5, steer: 0, shiftUp: false, shiftDown: false };
              prevPose = kw.getKartPose(LOCAL_KART_ID) ?? currPose;
              kw.step({ [LOCAL_KART_ID]: latestInput }, FIXED_DT);
              currPose = kw.getKartPose(LOCAL_KART_ID)!;
              accumulator -= FIXED_DT;
            }

            if (raceStartedRef.current) {
              // Soft wheel-to-wheel peer separation/bump against interpolated rivals
              const remotesNow = netRef.current.sampleRemotes();
              for (const rk of remotesNow) {
                const dx = currPose.pos.x - rk.pos.x;
                const dz = currPose.pos.z - rk.pos.z;
                const dy = Math.abs(currPose.pos.y - rk.pos.y);
                const distSq = dx * dx + dz * dz;
                const minSep = 1.24;
                if (dy < 0.75 && distSq > 1e-4 && distSq < minSep * minSep) {
                  const dist = Math.sqrt(distSq);
                  const nx = dx / dist;
                  const nz = dz / dist;
                  const overlap = minSep - dist;
                  const relVn =
                    (currPose.linvel.x - rk.linvel.x) * nx +
                    (currPose.linvel.z - rk.linvel.z) * nz;
                  const pushPos = Math.min(overlap * 0.45, 0.08);
                  const impulseVn = relVn < 0 ? -relVn * 0.85 : 0.55;
                  kw.nudgeKart(
                    LOCAL_KART_ID,
                    { x: nx * pushPos, y: 0, z: nz * pushPos },
                    { x: nx * impulseVn, y: 0, z: nz * impulseVn }
                  );
                  currPose = kw.getKartPose(LOCAL_KART_ID)!;
                }
              }

              // Emit compact local state at adaptive 16-20 Hz (0 Hz in lobby/countdown)
              stateEmitAccum += frameDt;
              const pCount = roomStateRef.current?.players.length ?? 2;
              const emitPeriod = pCount >= 4 ? 0.062 : 0.05;
              if (stateEmitAccum >= emitPeriod) {
                stateEmitAccum = 0;
                const snap = kw.getKartState(LOCAL_KART_ID);
                if (snap) {
                  const curTimer = lapTimerRef.current;
                  netSeqRef.current += 1;
                  netRef.current.sendClientState(netSeqRef.current, snap, {
                    lapNumber: curTimer.state.lapNumber,
                    progressFrac: curTimer.state.progressFrac,
                    hasStartedLap: curTimer.state.hasStartedLap,
                    finished: curTimer.state.lapNumber > targetLapsRef.current,
                    bestLapMs: curTimer.state.bestLapMs,
                  });
                }
              }
            }
          } else {
            const lobbyPose = kw.getKartPose(LOCAL_KART_ID);
            if (lobbyPose) {
              prevPose = lobbyPose;
              currPose = lobbyPose;
            }
          }
        } else if (isOnline) {
          netAccumulator = Math.min(netAccumulator + frameDt, netStepDt * 3);
          while (netAccumulator >= netStepDt) {
            const telBefore = kw.getKartTelemetry(LOCAL_KART_ID);
            const sampled = applySmartAutoShift(
              inputCtrl.sample(netStepDt, telBefore?.speedMps ?? 0, touchStateRef.current),
              telBefore,
              netStepDt
            );
            latestInput = raceStartedRef.current
              ? sampled
              : { throttle: 0, brake: 0.4, steer: 0, shiftUp: false, shiftDown: false };
            prevPose = kw.getKartPose(LOCAL_KART_ID) ?? currPose;
            netSeqRef.current += 1;
            predRef.current!.stepTick(netSeqRef.current, latestInput);
            netRef.current.sendInput(netSeqRef.current, latestInput);
            currPose = kw.getKartPose(LOCAL_KART_ID)!;
            netAccumulator -= netStepDt;
          }
          predRef.current!.stepVisualSmoothing(frameDt);
        } else if (!pausedOffline) {
          if (raceStartedRef.current && !offlineFinishedRef.current) {
            offlineRaceElapsedMsRef.current += frameDt * 1000;
          }
          accumulator = Math.min(accumulator + frameDt, FIXED_DT * 6);
          while (accumulator >= FIXED_DT) {
            const telBefore = kw.getKartTelemetry(LOCAL_KART_ID);
            const sampled = applySmartAutoShift(
              inputCtrl.sample(FIXED_DT, telBefore?.speedMps ?? 0, touchStateRef.current),
              telBefore,
              FIXED_DT
            );
            latestInput = raceStartedRef.current
              ? sampled
              : { throttle: 0, brake: 0.4, steer: 0, shiftUp: false, shiftDown: false };
            prevPose = currPose;

            const stepInputs: Record<string, KartInput> = { [LOCAL_KART_ID]: latestInput };

            if (aiRacersRef.current.length > 0) {
              if (!raceStartedRef.current) {
                for (const ai of aiRacersRef.current) {
                  stepInputs[ai.id] = { throttle: 0.35, brake: 0.6, steer: 0, shiftUp: false, shiftDown: false };
                }
              } else {
                const perceptions: AiKartPerception[] = [
                  {
                    id: LOCAL_KART_ID,
                    pos: currPose.pos,
                    rot: currPose.rot,
                    telemetry: telBefore!,
                    kartId: kartIdRef.current,
                  },
                  ...aiRacersRef.current.map((ai) => ({
                    id: ai.id,
                    pos: kw.getKartPose(ai.id)!.pos,
                    rot: kw.getKartPose(ai.id)!.rot,
                    telemetry: kw.getKartTelemetry(ai.id)!,
                    kartId: ai.kartId,
                  })),
                ];
                for (let i = 0; i < aiRacersRef.current.length; i++) {
                  const ai = aiRacersRef.current[i]!;
                  stepInputs[ai.id] = ai.driver.computeInput(
                    perceptions[i + 1]!,
                    perceptions,
                    activeTrack
                  );
                }
              }
            }

            kw.step(stepInputs, FIXED_DT);
            currPose = kw.getKartPose(LOCAL_KART_ID)!;
            accumulator -= FIXED_DT;
          }
        }

        const useNetStep = isOnline && !clientAuth;
        const stepSpan = useNetStep ? netStepDt : FIXED_DT;
        const alpha = (useNetStep ? netAccumulator : accumulator) / stepSpan;
        pInterp.set(
          prevPose.pos.x + (currPose.pos.x - prevPose.pos.x) * alpha,
          prevPose.pos.y + (currPose.pos.y - prevPose.pos.y) * alpha,
          prevPose.pos.z + (currPose.pos.z - prevPose.pos.z) * alpha
        );
        qPrev.set(prevPose.rot.x, prevPose.rot.y, prevPose.rot.z, prevPose.rot.w);
        qCurr.set(currPose.rot.x, currPose.rot.y, currPose.rot.z, currPose.rot.w);
        qInterp.slerpQuaternions(qPrev, qCurr, alpha);

        if (useNetStep && predRef.current) {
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
        const timer = lapTimerRef.current;

        // Update AI Rivals Visuals + Exact Sector-Validated Lap Timing
        const aiPositions: Vec3[] = [];
        const remoteMarkers: MinimapRacerMarker[] = [];
        for (const ai of aiRacersRef.current) {
          const ap = kw.getKartPose(ai.id);
          const at = kw.getKartTelemetry(ai.id);
          if (ap && at) {
            ai.rig.root.position.set(ap.pos.x, ap.pos.y, ap.pos.z);
            ai.rig.root.quaternion.set(ap.rot.x, ap.rot.y, ap.rot.z, ap.rot.w);
            ai.rig.updateFromTelemetry(at, KART_CONFIGS[ai.kartId]);
            aiPositions.push(ap.pos);
            remoteMarkers.push({ pos: ap.pos, name: ai.name, color: '#f97316' });

            if (!ai.finished) {
              ai.timer.update(
                ap.pos.x,
                ap.pos.z,
                raceStartedRef.current ? frameDt : 0,
                (lapMs, valid) => {
                  if (valid && (ai.bestLapMs === null || lapMs < ai.bestLapMs)) {
                    ai.bestLapMs = lapMs;
                  }
                },
                ap.pos.y
              );
              if (ai.timer.state.lapNumber > targetLapsRef.current) {
                ai.finished = true;
                ai.finishTimeMs = offlineRaceElapsedMsRef.current;
              }
            }
          }
        }

        // Update Online Remote Players + Track Their Real-Time Progress & Overhead Nameplates
        const remotePositions: Vec3[] = [...aiPositions];
        const onlineRankEntries: Array<{
          id: string;
          name: string;
          isPlayer: boolean;
          kartId: string;
          lapNumber: number;
          progressFrac: number;
          hasStartedLap: boolean;
          raceStarted: boolean;
          finished: boolean;
          finishTimeMs: number | null;
          bestLapMs: number | null;
        }> = [];

        if (isOnline) {
          const remotes = netRef.current.sampleRemotes();
          const activeIds = new Set<string>();
          const markerPalette = ['#38bdf8', '#f97316', '#a855f7', '#eab308', '#ec4899', '#22c55e'];
          for (const rk of remotes) {
            activeIds.add(rk.id);
            remotePositions.push(rk.pos);
            const pInfo = roomStateRef.current?.players.find((p) => p.id === rk.id);
            const slotIdx = pInfo?.slotIndex ?? 1;
            const markerColor = markerPalette[slotIdx % markerPalette.length]!;
            const displayName = pInfo?.name ?? rk.id;

            let entry = remoteRigsRef.current.get(rk.id);
            if (!entry || entry.kartId !== rk.kartId || entry.trackId !== activeTrack.def.id) {
              if (entry) scene.remove(entry.rig.root);
              const rCfg = KART_CONFIGS[rk.kartId];
              const newRig = createKartVisualRig(rCfg, slotIdx % 3, {
                raceNumber: `${(slotIdx + 1) * 11}`,
              });
              newRig.setHeadVisible(true);
              newRig.setNameplate(displayName, markerColor);
              newRig.bindCsm(trackHandleRef.current?.csm ?? null);
              scene.add(newRig.root);
              const rTimer = new RaceLapTimer(activeTrack);
              rTimer.update(rk.pos.x, rk.pos.z, 0, undefined, rk.pos.y);
              entry = {
                rig: newRig,
                kartId: rk.kartId,
                spin: 0,
                timer: rTimer,
                trackId: activeTrack.def.id,
              };
              remoteRigsRef.current.set(rk.id, entry);
            } else {
              entry.rig.setNameplate(displayName, markerColor);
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

            entry.timer.update(rk.pos.x, rk.pos.z, raceStartedRef.current ? frameDt : 0, undefined, rk.pos.y);
            remoteMarkers.push({ pos: rk.pos, name: displayName, color: markerColor });
            onlineRankEntries.push({
              id: rk.id,
              name: displayName,
              isPlayer: false,
              kartId: rk.kartId,
              lapNumber: entry.timer.state.lapNumber,
              progressFrac: entry.timer.state.progressFrac,
              hasStartedLap: entry.timer.state.hasStartedLap,
              raceStarted: raceStartedRef.current,
              finished: entry.timer.state.lapNumber > targetLapsRef.current,
              finishTimeMs: null,
              bestLapMs: entry.timer.state.bestLapMs,
            });
          }
          for (const [id, entry] of remoteRigsRef.current) {
            if (!activeIds.has(id)) {
              scene.remove(entry.rig.root);
              remoteRigsRef.current.delete(id);
            }
          }
        }

        // Lap Timing & 20 Hz Sampled-State Ghost
        let ghostSamplePos: Vec3 | null = null;
        if (venueRef.current !== 'proving-ground' && tel) {
          timer.update(
            pInterp.x,
            pInterp.z,
            raceStartedRef.current ? frameDt : 0,
            (lapMs, valid) => {
              if (valid) {
                const finalized = ghostRecRef.current.finalize(
                  activeTrack.def.id,
                  kartIdRef.current,
                  lapMs
                );
                if (finalized) {
                  const curBest = ghostPlayerRef.current.getRecording();
                  if (!curBest || finalized.lapTimeMs < curBest.lapTimeMs) {
                    saveGhost(finalized);
                    ghostPlayerRef.current.setRecording(finalized);
                  }
                }
              }
            },
            pInterp.y
          );

          if (timer.state.lapNumber !== prevLapNumber) {
            prevLapNumber = timer.state.lapNumber;
            ghostRecRef.current.startNewLap();

            if (
              !isOnline &&
              venueRef.current === 'quick-race' &&
              timer.state.lapNumber > targetLapsRef.current &&
              !offlineFinishedRef.current
            ) {
              offlineFinishedRef.current = true;
              const ranked = rankRacers([
                {
                  id: LOCAL_KART_ID,
                  name: playerNameRef.current || 'You',
                  isPlayer: true,
                  kartId: kartIdRef.current,
                  lapNumber: timer.state.lapNumber,
                  progressFrac: timer.state.progressFrac,
                  hasStartedLap: timer.state.hasStartedLap,
                  raceStarted: true,
                  finished: true,
                  finishTimeMs: offlineRaceElapsedMsRef.current,
                  bestLapMs: timer.state.bestLapMs,
                },
                ...aiRacersRef.current.map((ai) => ({
                  id: ai.id,
                  name: ai.name,
                  isPlayer: false,
                  kartId: ai.kartId,
                  lapNumber: ai.timer.state.lapNumber,
                  progressFrac: ai.timer.state.progressFrac,
                  hasStartedLap: ai.timer.state.hasStartedLap,
                  raceStarted: true,
                  finished: ai.finished,
                  finishTimeMs: ai.finishTimeMs,
                  bestLapMs: ai.bestLapMs,
                })),
              ]);
              const rows: RaceResultRow[] = ranked.map((r) => ({
                id: r.id,
                name: r.name,
                isBot: !r.isPlayer,
                kartId: r.kartId as KartClassId,
                place: r.place,
                finishTimeMs: r.finishTimeMs,
                bestLapMs: r.bestLapMs,
              }));
              setRaceResults(rows);

              if (championshipRef.current.active) {
                const updatedPts = { ...championshipRef.current.pointsByName };
                for (const r of ranked) {
                  updatedPts[r.name] = (updatedPts[r.name] ?? 0) + r.pointsAwarded;
                }
                const nextChamp = { ...championshipRef.current, pointsByName: updatedPts };
                championshipRef.current = nextChamp;
                setChampionship(nextChamp);
              }
            }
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

        const rankedLive = rankRacers([
          {
            id: LOCAL_KART_ID,
            name: playerNameRef.current || 'You',
            isPlayer: true,
            kartId: kartIdRef.current,
            lapNumber: timer.state.lapNumber,
            progressFrac: timer.state.progressFrac,
            hasStartedLap: timer.state.hasStartedLap,
            raceStarted: raceStartedRef.current,
            finished: offlineFinishedRef.current,
            finishTimeMs: offlineFinishedRef.current ? offlineRaceElapsedMsRef.current : null,
            bestLapMs: timer.state.bestLapMs,
          },
          ...(isOnline
            ? onlineRankEntries
            : aiRacersRef.current.map((ai) => ({
                id: ai.id,
                name: ai.name,
                isPlayer: false,
                kartId: ai.kartId,
                lapNumber: ai.timer.state.lapNumber,
                progressFrac: ai.timer.state.progressFrac,
                hasStartedLap: ai.timer.state.hasStartedLap,
                raceStarted: raceStartedRef.current,
                finished: ai.finished,
                finishTimeMs: ai.finishTimeMs,
                bestLapMs: ai.bestLapMs,
              }))),
        ]);
        const playerPlace = rankedLive.find((r) => r.id === LOCAL_KART_ID)?.place ?? 1;

        if (rig && tel) {
          rig.root.position.copy(pInterp);
          rig.root.quaternion.copy(qInterp);
          const deltaMs = timer.state.liveDeltaMs;
          rig.updateFromTelemetry(tel, cfg, {
            lapText: `L${timer.state.lapNumber} ${formatLapTimeMs(timer.state.currentLapMs)}`,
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
            const swayX = comfort ? 0 : THREE.MathUtils.clamp(-tel.latG * 0.024, -0.038, 0.038);
            const pitchZ = comfort ? 0 : THREE.MathUtils.clamp(tel.lonG * 0.018, -0.028, 0.028);

            let kerbJitter = 0;
            if (!comfort && tel.speedKmh > 15) {
              if (tel.wheels.some((w) => w.contact && (w.surface === 'kerb' || w.surface === 'gravel' || w.surface === 'cobblestone'))) {
                kerbJitter = Math.sin(now * 0.08) * 0.005;
              }
            }

            const eyeLocal = new THREE.Vector3(swayX, 0.51 + kerbJitter, 0.16 + pitchZ);
            eyeLocal.applyQuaternion(qInterp).add(pInterp);

            const lookBack = inputCtrl.isLookingBack();
            const lookYaw = lookBack ? Math.PI : inputCtrl.getLookYawRad();
            const lookDir = new THREE.Vector3(
              Math.sin(lookYaw) * 4.8,
              0.27,
              -Math.cos(lookYaw) * 4.8
            );
            const lookLocal = lookDir.applyQuaternion(qInterp).add(pInterp);

            camera.position.copy(eyeLocal);
            const leanAngle = comfort ? 0 : THREE.MathUtils.clamp(tel.latG * 0.032, -0.055, 0.055);
            const headLean = comfort ? 0 : (controls.cvActive && controls.faceDetected ? controls.headLeanRad * 0.45 : 0);
            camera.up
              .set(Math.sin(leanAngle + headLean), Math.cos(leanAngle + headLean), 0)
              .applyQuaternion(qInterp);
            camera.lookAt(lookLocal);

            const targetFov = comfort
              ? 86
              : 86 + Math.min(12, tel.speedKmh * 0.095) + (tel.nitroActive ? 7.5 : 0);
            if (Math.abs(camera.fov - targetFov) > 0.1) {
              camera.fov = targetFov;
              camera.updateProjectionMatrix();
              trackHandleRef.current?.csm?.updateFrustums();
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
              trackHandleRef.current?.csm?.updateFrustums();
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
              trackHandleRef.current?.csm?.updateFrustums();
            }
          }
        }

        const wantsShadows = qualityRef.current === 'high' && !shadowsForcedOff;
        if (renderer.shadowMap.enabled !== wantsShadows) {
          renderer.shadowMap.enabled = wantsShadows;
          renderer.shadowMap.needsUpdate = true;
        }

        // Feature 3: Dynamic CubeMap Reflections around player kart
        if (qualityRef.current === 'high' && dynReflect && rig) {
          dynReflect.captureIfDue(renderer, scene, pInterp, [rig.root], isSoftwareWebGL ? 18 : 3);
          rig.setDynamicEnvMap(dynReflect.texture);
        }

        // Features 8, 9, 10: Cinematic PostFX (Heat Haze + God Rays + Per-Object Motion Blur)
        const sunDir = trackHandleRef.current?.sunDir ?? new THREE.Vector3(0.55, 0.45, 0.65).normalize();
        const isHighFx = qualityRef.current === 'high' && postFx !== null;
        if (isHighFx && postFx) {
          const heatEmitters: HeatEmitterSample[] = [];
          if (rig && tel) {
            const exhaustWorld = rig.exhaustLocalPos.clone().applyQuaternion(qInterp).add(pInterp);
            const heatPower = tel.nitroActive
              ? 1.35
              : tel.rpm > cfg.redlineRpm * 0.72
                ? 0.52
                : tel.speedKmh > 5
                  ? 0.22
                  : 0.1;
            heatEmitters.push({ worldPos: exhaustWorld, intensity: heatPower });
          }
          // Include closest visible rival ahead so exhaust shimmer appears behind ahead karts too
          let bestAheadDist = 24;
          let aheadWorld: THREE.Vector3 | null = null;
          for (const ai of aiRacersRef.current) {
            const d = ai.rig.root.position.distanceTo(pInterp);
            if (d > 1.2 && d < bestAheadDist) {
              bestAheadDist = d;
              aheadWorld = ai.rig.exhaustLocalPos.clone().applyQuaternion(ai.rig.root.quaternion).add(ai.rig.root.position);
            }
          }
          for (const [, rem] of remoteRigsRef.current) {
            const d = rem.rig.root.position.distanceTo(pInterp);
            if (d > 1.2 && d < bestAheadDist) {
              bestAheadDist = d;
              aheadWorld = rem.rig.exhaustLocalPos.clone().applyQuaternion(rem.rig.root.quaternion).add(rem.rig.root.position);
            }
          }
          if (aheadWorld) {
            heatEmitters.push({ worldPos: aheadWorld, intensity: 0.65 });
          }

          postFx.render({
            renderer,
            scene,
            camera,
            heroRoot: rig?.root ?? null,
            sunDir,
            speedKmh: tel?.speedKmh ?? 0,
            timeSec: now * 0.001,
            dryWeather: weatherRef.current === 'dry',
            indoor: trackIdRef.current === 'neon-warehouse',
            heatEmitters,
          });
        } else {
          renderer.render(scene, camera);
        }

        frameCount += 1;
        wallFpsAccum += Math.max(0.001, rawDt);
        hudAccum += frameDt;
        if (wallFpsAccum >= 0.5) {
          const trueFps = Math.round(frameCount / wallFpsAccum);
          currentTrueFps = trueFps;
          setFps(trueFps);
          if (trueFps < 34 && (!shadowsForcedOff || trueFps < 22)) {
            lowFpsStrikes += 1;
            if (lowFpsStrikes >= 3) {
              shadowsForcedOff = true;
              renderer.setPixelRatio(trueFps < 22 ? 0.75 : 1);
            }
          } else {
            lowFpsStrikes = 0;
          }
          setGamepadName(inputCtrl.getConnectedGamepadName());
          frameCount = 0;
          wallFpsAccum = 0;
        }
        if (hudAccum >= 0.10 && tel) {
          setTelemetry(tel);
          setLiveInput(latestInput);
          setPlayerPosState({ x: pInterp.x, y: pInterp.y, z: pInterp.z });
          setGhostPosState(ghostSamplePos);
          setRemotePosList(remotePositions);
          setRemoteMarkerList(remoteMarkers);
          setRacePos(playerPlace);
          setTotalRacers(
            isOnline
              ? Math.max(1 + remotePositions.length, roomStateRef.current?.players.length ?? 1)
              : venueRef.current === 'quick-race'
                ? 4
                : 1
          );
          setLapTimingState({ ...timer.state });
          setNetStats({ ...netRef.current.stats });
          if (predRef.current) {
            setReconcileMetrics({ ...predRef.current.metrics });
          }
          if (controls.cvActive) {
            const anyOff = tel.wheels.some((w) => w.contact && (w.surface === 'grass' || w.surface === 'gravel'));
            cvBridgeRef.current.metrics.pushSample({
              tMs: now,
              source: controls.source,
              gameFps: currentTrueFps,
              cvFps: controls.cvFps,
              inferMs: controls.inferMs,
              totalLatencyMs: controls.totalLatencyMs,
              rawSteer: controls.rawNormalizedSteer,
              filteredSteer: controls.filteredSteer,
              throttle: latestInput.throttle,
              brake: latestInput.brake,
              speedKmh: tel.speedKmh,
              offTrack: anyOff,
              ruleMatchMlp: controls.ruleGesture === controls.mlpGesture,
            });
          }
          hudAccum = 0;
        }
      };

      rafId = requestAnimationFrame(tick);
    })();

    const netInst = netRef.current;
    const audioInst = audioRef.current;
    const cvInst = cvBridgeRef.current;
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      inputCtrl.detach();
      netInst.disconnect();
      cvInst.stop();
      audioInst.dispose();
      dynReflectRef.current?.dispose();
      postFxRef.current?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [handleCycleCamera, rebuildVenueWorld, spawnLocalKart, getCompiledTrack]);

  const handleToggleCv = useCallback(() => {
    audioRef.current.unlock();
    const bridge = cvBridgeRef.current;
    bridge.onHorn = () => audioRef.current.triggerHorn();
    bridge.onStatusChange = () => {
      setCvEnabled(controls.cvActive);
      setCvInitializing(controls.cvInitializing);
      setCvError(controls.cvError);
    };

    if (controls.cvActive || controls.cvInitializing) {
      bridge.stop();
      setCvEnabled(false);
      setCvInitializing(false);
    } else {
      controls.autoAccel = bridge.settings.autoThrottle;
      setAutoAccel(controls.autoAccel);
      setCvInitializing(true);
      setCvError(null);
      void bridge.start();
    }
  }, []);

  const handleToggleAutoAccel = useCallback(() => {
    setAutoAccel((prev) => {
      const next = !prev;
      controls.autoAccel = next;
      cvBridgeRef.current.updateSettings({ autoThrottle: next });
      return next;
    });
  }, []);

  const cfg = KART_CONFIGS[kartId];
  const activeTrack = getTrackById(selectedTrackId);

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
          Initializing Rapier WASM &amp; {activeTrack.def.name}…
        </div>
      )}
      <CockpitHud
        venue={venue}
        track={activeTrack}
        targetLaps={targetLaps}
        playerPos={playerPosState}
        ghostPos={ghostPosState}
        remotePositions={remotePosList}
        remoteRacers={remoteMarkerList}
        lapTiming={lapTimingState}
        racePos={racePos}
        totalRacers={totalRacers}
        countdownText={countdownText}
        f3Visible={f3Visible}
        kartId={kartId}
        aiDifficulty={aiDifficulty}
        quality={quality}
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
        onSelectAiDifficulty={handleSelectAiDifficulty}
        onToggleQuality={handleToggleQuality}
        onConnectOnline={handleConnectOnline}
        onDisconnectOnline={handleDisconnectOnline}
        onSelectKart={(id) => handleSelectKart(id, 0)}
        onCycleCamera={handleCycleCamera}
        onReset={handleReset}
        onOpenHub={() => setHubTab('race')}
        autoShift={autoShift}
        onToggleAutoShift={() => {
          setAutoShift((v) => {
            const next = !v;
            autoShiftRef.current = next;
            return next;
          });
        }}
        cvEnabled={cvEnabled}
        cvInitializing={cvInitializing}
        autoAccel={autoAccel}
        inputSource={controls.source}
        onToggleCv={handleToggleCv}
        onToggleAutoAccel={handleToggleAutoAccel}
      />
      {cvError && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            bottom: 84,
            left: 14,
            maxWidth: 300,
            background: 'rgba(127, 29, 29, 0.92)',
            border: '1px solid #ef4444',
            color: '#fecaca',
            padding: '8px 10px',
            borderRadius: 10,
            fontSize: 11,
            zIndex: 30,
          }}
        >
          CV Error: {cvError}
        </div>
      )}
      {cvEnabled && (
        <CvOverlay
          bridge={cvBridgeRef.current}
          onOpenCalibration={() => setCvCalibOpen(true)}
          onDisableCv={handleToggleCv}
        />
      )}
      <CvCalibrationModal
        open={cvCalibOpen}
        bridge={cvBridgeRef.current}
        onClose={() => setCvCalibOpen(false)}
      />
      <HubOverlay
        openTab={hubTab}
        onClose={() => setHubTab(null)}
        onSelectTab={setHubTab}
        venue={venue}
        selectedTrackId={selectedTrackId}
        weather={weather}
        targetLaps={targetLaps}
        aiDifficulty={aiDifficulty}
        kartId={kartId}
        liveryIdx={liveryIdx}
        tuning={tuning}
        quality={quality}
        comfortMode={comfortMode}
        audioMuted={audioMuted}
        touchEnabled={touchEnabled}
        gamepadConnectedName={gamepadName}
        steerSensitivity={steerSensitivity}
        steerDeadzone={steerDeadzone}
        playerName={playerName}
        roomInput={roomInput}
        netStats={netStats}
        roomState={roomState}
        raceResults={raceResults}
        championship={championship}
        onStartRaceSession={handleStartRaceSession}
        onAdvanceChampionship={handleAdvanceChampionship}
        onChangeKart={handleSelectKart}
        onChangeTuning={handleChangeTuning}
        onResetTuning={handleResetTuning}
        onChangePlayerName={(name) => {
          setPlayerName(name);
          playerNameRef.current = name;
          try {
            localStorage.setItem('apex_driver_name', name);
          } catch {
            // ignore
          }
          if (netRef.current.stats.connected) {
            netRef.current.sendLobbyUpdate({ name });
          }
        }}
        onChangeRoomInput={setRoomInput}
        onCreateOnlineRoom={handleCreateLobbyRoom}
        onJoinOnlineRoom={handleJoinLobbyRoom}
        onDisconnectOnline={handleDisconnectOnline}
        onLobbyToggleReady={() => {
          const me = roomState?.players.find((p) => p.id === netStats.playerId);
          netRef.current.sendLobbyUpdate({ ready: !(me?.ready ?? false) });
        }}
        onLobbyChangeKart={(kid: KartClassId) => {
          setKartId(kid);
          kartIdRef.current = kid;
          netRef.current.sendLobbyUpdate({ kartId: kid });
        }}
        onLobbyHostSettings={(settings: Partial<RoomSettings>) => {
          netRef.current.sendLobbyUpdate({ settings });
        }}
        onLobbyStartRace={() => netRef.current.sendStartRace()}
        onLobbyRematch={() => netRef.current.sendRematch()}
        hasUrlRoomInvite={Boolean(urlRoomParam)}
        mpBusy={mpBusy}
        onToggleQuality={handleToggleQuality}
        onToggleComfort={handleToggleComfort}
        onToggleAudio={handleToggleMute}
        onToggleTouch={() => setTouchEnabled((v) => !v)}
        onChangeSteerSensitivity={(val) => {
          setSteerSensitivity(val);
          steerSensRef.current = val;
          inputCtrlRef.current?.setCalibration(val, steerDeadRef.current);
        }}
        onChangeSteerDeadzone={(val) => {
          setSteerDeadzone(val);
          steerDeadRef.current = val;
          inputCtrlRef.current?.setCalibration(steerSensRef.current, val);
        }}
        onDismissResults={() => setRaceResults(null)}
        cvBridge={cvBridgeRef.current}
        cvEnabled={cvEnabled}
        onToggleCv={handleToggleCv}
        onOpenCvCalibration={() => {
          setHubTab(null);
          setCvCalibOpen(true);
        }}
      />
      <TouchControls
        visible={touchEnabled}
        isSequential={cfg.drivetrainType === 'sequential'}
        touchStateRef={touchStateRef}
      />
    </div>
  );
};
