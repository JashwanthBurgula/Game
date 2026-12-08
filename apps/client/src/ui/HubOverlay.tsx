import React, { useState } from 'react';
import {
  KART_CONFIGS,
  KART_IDS,
  MAX_ROOM_PLAYERS,
  PHYSICS_VERSION,
  TRACK_LIST,
  TUNING_DESCRIPTORS,
  formatLapTimeMs,
  type KartClassId,
  type KartTuning,
  type RaceResultRow,
  type RoomSettings,
  type RoomTrackId,
  type ServerRoomStateMsg,
  type TrackId,
  type WeatherCondition,
} from '@apex/shared';
import { loadSavedGhost } from '../storage/localRecords.js';
import {
  IconSliders,
  IconSound,
  IconTouch,
  IconTrack,
  IconTrophy,
  IconUsers,
  IconWebcam,
  IconWrench,
} from './Icons.js';
import type { QualityPreset, VenueMode } from './CockpitHud.js';
import type { NetStats } from '../net/clientNet.js';
import type { GestureVisionBridge } from '../input/gesture.js';
import type { ExportedMlpWeights } from '../vision/classifier.js';
import type { CameraHeightTag, HandSizeTag, LightingCondition } from '../tools/recorder.js';

export type HubTab = 'race' | 'garage' | 'multiplayer' | 'records' | 'settings';

export interface ChampionshipState {
  active: boolean;
  roundIndex: number; // 0..3
  pointsByName: Record<string, number>;
}

interface HubOverlayProps {
  openTab: HubTab | null;
  onClose: () => void;
  onSelectTab: (tab: HubTab) => void;
  venue: VenueMode;
  selectedTrackId: TrackId;
  weather: WeatherCondition;
  targetLaps: number;
  aiDifficulty: 'easy' | 'medium' | 'hard' | 'pro';
  kartId: KartClassId;
  liveryIdx: number;
  tuning: KartTuning;
  quality: QualityPreset;
  comfortMode: boolean;
  audioMuted: boolean;
  touchEnabled: boolean;
  gamepadConnectedName: string | null;
  steerSensitivity: number;
  steerDeadzone: number;
  playerName: string;
  roomInput: string;
  netStats: NetStats;
  roomState: ServerRoomStateMsg | null;
  raceResults: RaceResultRow[] | null;
  championship: ChampionshipState;
  onStartRaceSession: (opts: {
    venue: VenueMode;
    trackId: TrackId;
    weather: WeatherCondition;
    laps: number;
    aiDifficulty: 'easy' | 'medium' | 'hard' | 'pro';
    kartId: KartClassId;
    startChampionship?: boolean;
  }) => void;
  onAdvanceChampionship: () => void;
  onChangeKart: (kartId: KartClassId, liveryIdx: number) => void;
  onChangeTuning: (next: KartTuning) => void;
  onResetTuning: () => void;
  onChangePlayerName: (name: string) => void;
  onChangeRoomInput: (code: string) => void;
  onCreateOnlineRoom: (opts: {
    trackId: TrackId;
    laps: number;
    weather: WeatherCondition;
    kartId: KartClassId;
  }) => void;
  onJoinOnlineRoom: (opts: { kartId: KartClassId }) => void;
  onDisconnectOnline: () => void;
  onLobbyToggleReady: () => void;
  onLobbyChangeKart: (kartId: KartClassId) => void;
  onLobbyHostSettings: (settings: Partial<RoomSettings>) => void;
  onLobbyStartRace: () => void;
  onLobbyRematch: () => void;
  hasUrlRoomInvite: boolean;
  mpBusy: boolean;
  onToggleQuality: () => void;
  onToggleComfort: () => void;
  onToggleAudio: () => void;
  onToggleTouch: () => void;
  onChangeSteerSensitivity: (val: number) => void;
  onChangeSteerDeadzone: (val: number) => void;
  onDismissResults: () => void;
  cvBridge: GestureVisionBridge;
  cvEnabled: boolean;
  onToggleCv: () => void;
  onOpenCvCalibration: () => void;
}

const CARD_STYLE: React.CSSProperties = {
  background: 'rgba(15, 23, 42, 0.85)',
  border: '1px solid rgba(148, 163, 184, 0.22)',
  borderRadius: 10,
  padding: '10px 12px',
};

const btnStyle = (active: boolean, disabled = false): React.CSSProperties => ({
  border: active ? '1px solid rgba(56, 189, 248, 0.9)' : '1px solid rgba(148, 163, 184, 0.28)',
  background: active ? 'rgba(14, 165, 233, 0.26)' : 'rgba(15, 23, 42, 0.92)',
  color: disabled ? '#64748b' : active ? '#e0f2fe' : '#e2e8f0',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 12,
  fontWeight: 600,
  cursor: disabled ? 'not-allowed' : 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
});

export const HubOverlay: React.FC<HubOverlayProps> = ({
  openTab,
  onClose,
  onSelectTab,
  venue,
  selectedTrackId,
  weather,
  targetLaps,
  aiDifficulty,
  kartId,
  liveryIdx,
  tuning,
  quality,
  comfortMode,
  audioMuted,
  touchEnabled,
  gamepadConnectedName,
  steerSensitivity,
  steerDeadzone,
  playerName,
  roomInput,
  netStats,
  roomState,
  raceResults,
  championship,
  onStartRaceSession,
  onAdvanceChampionship,
  onChangeKart,
  onChangeTuning,
  onResetTuning,
  onChangePlayerName,
  onChangeRoomInput,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  onDisconnectOnline,
  onLobbyToggleReady,
  onLobbyChangeKart,
  onLobbyHostSettings,
  onLobbyStartRace,
  onLobbyRematch,
  hasUrlRoomInvite,
  mpBusy,
  onToggleQuality,
  onToggleComfort,
  onToggleAudio,
  onToggleTouch,
  onChangeSteerSensitivity,
  onChangeSteerDeadzone,
  onDismissResults,
  cvBridge,
  cvEnabled,
  onToggleCv,
  onOpenCvCalibration,
}) => {
  const [draftVenue, setDraftVenue] = useState<VenueMode>(venue);
  const [draftTrack, setDraftTrack] = useState<TrackId>(selectedTrackId);
  const [draftWeather, setDraftWeather] = useState<WeatherCondition>(weather);
  const [draftLaps, setDraftLaps] = useState<number>(targetLaps);
  const [draftDiff, setDraftDiff] = useState<'easy' | 'medium' | 'hard' | 'pro'>(aiDifficulty);
  const [hoveredTooltip, setHoveredTooltip] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [cvWeightMsg, setCvWeightMsg] = useState<string | null>(null);
  const [, bumpCvUi] = useState(0);
  const [mpMode, setMpMode] = useState<'create' | 'join'>(() =>
    hasUrlRoomInvite ? 'join' : 'create'
  );
  const [mpKart, setMpKart] = useState<KartClassId>(kartId);
  const [nameError, setNameError] = useState<string | null>(null);

  // Race Podium / Results Modal
  if (raceResults && !openTab) {
    const standingsEntries = Object.entries(championship.pointsByName).sort((a, b) => b[1] - a[1]);
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(2, 6, 23, 0.72)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          zIndex: 60,
        }}
      >
        <div
          style={{
            width: 'min(540px, 100%)',
            maxHeight: '90vh',
            overflowY: 'auto',
            background: 'rgba(10, 16, 30, 0.96)',
            border: '1px solid rgba(56, 189, 248, 0.4)',
            borderRadius: 14,
            padding: 16,
            color: '#f8fafc',
            boxShadow: '0 20px 50px rgba(0,0,0,0.65)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <IconTrophy size={20} color="#facc15" />
              <span style={{ fontSize: 17, fontWeight: 800 }}>
                {championship.active
                  ? `Championship Round ${championship.roundIndex + 1}/4 Results`
                  : 'Race Finished — Podium Standings'}
              </span>
            </div>
            <button onClick={onDismissResults} style={btnStyle(false)}>
              Close
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
            {raceResults.map((row) => (
              <div
                key={row.id}
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: !row.isBot && row.id === (netStats.playerId || 'local_player')
                    ? 'rgba(14, 165, 233, 0.22)'
                    : 'rgba(15, 23, 42, 0.85)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  fontSize: 12,
                }}
              >
                <span>
                  <strong style={{ color: row.place === 1 ? '#facc15' : '#38bdf8' }}>P{row.place}</strong>{' '}
                  {row.name} {row.isBot ? '(AI)' : ''} · {KART_CONFIGS[row.kartId]?.name}
                </span>
                <span style={{ color: '#cbd5e1' }}>
                  {row.finishTimeMs !== null ? formatLapTimeMs(row.finishTimeMs) : 'Running'}
                </span>
              </div>
            ))}
          </div>

          {championship.active && standingsEntries.length > 0 && (
            <div style={{ ...CARD_STYLE, marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#facc15', marginBottom: 6 }}>
                Championship Standings
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 6 }}>
                {standingsEntries.map(([name, pts], idx) => (
                  <div key={name} className="mono" style={{ fontSize: 11, color: '#e2e8f0' }}>
                    #{idx + 1} {name}: <strong>{pts} pts</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {championship.active && championship.roundIndex < 3 ? (
              <button onClick={onAdvanceChampionship} style={btnStyle(true)}>
                Next Championship Track ({championship.roundIndex + 2}/4)
              </button>
            ) : null}
            {netStats.connected ? (
              roomState?.hostId === netStats.playerId ? (
                <button onClick={onLobbyRematch} style={btnStyle(true)}>
                  Back to Room Lobby (Rematch)
                </button>
              ) : (
                <span style={{ fontSize: 12, color: '#94a3b8' }}>Waiting for host rematch...</span>
              )
            ) : (
              <button
                onClick={() =>
                  onStartRaceSession({
                    venue,
                    trackId: selectedTrackId,
                    weather,
                    laps: targetLaps,
                    aiDifficulty,
                    kartId,
                  })
                }
                style={btnStyle(true)}
              >
                Race Again
              </button>
            )}
            <button onClick={() => onSelectTab('race')} style={btnStyle(false)}>
              Main Hub
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!openTab) return null;

  const myPlayer = roomState?.players.find((p) => p.id === netStats.playerId) ?? null;
  const amHost = Boolean(myPlayer?.isHost);
  const inviteUrl =
    typeof window !== 'undefined' && netStats.roomId
      ? `${window.location.origin}${window.location.pathname}?room=${netStats.roomId}`
      : '';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 12,
        zIndex: 55,
      }}
    >
      <div
        style={{
          width: 'min(760px, 100%)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'rgba(8, 13, 24, 0.96)',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          borderRadius: 14,
          color: '#f8fafc',
          boxShadow: '0 22px 56px rgba(0, 0, 0, 0.65)',
          overflow: 'hidden',
        }}
      >
        {/* Top Tab Navigation Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            borderBottom: '1px solid rgba(148, 163, 184, 0.2)',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button onClick={() => onSelectTab('race')} style={btnStyle(openTab === 'race')}>
              <IconTrack size={14} /> Single Player
            </button>
            <button onClick={() => onSelectTab('garage')} style={btnStyle(openTab === 'garage')}>
              <IconWrench size={14} /> Garage & Setup
            </button>
            <button onClick={() => onSelectTab('multiplayer')} style={btnStyle(openTab === 'multiplayer')}>
              <IconUsers size={14} /> Multiplayer
            </button>
            <button onClick={() => onSelectTab('records')} style={btnStyle(openTab === 'records')}>
              <IconTrophy size={14} /> Records
            </button>
            <button onClick={() => onSelectTab('settings')} style={btnStyle(openTab === 'settings')}>
              <IconSliders size={14} /> Settings
            </button>
          </div>
          <button onClick={onClose} style={btnStyle(false)}>
            Resume Track
          </button>
        </div>

        {/* Scrollable Tab Body */}
        <div style={{ padding: 14, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {openTab === 'race' && (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(
                  [
                    ['quick-race', 'Quick Race (vs 3 AI)'],
                    ['time-trial', 'Time Trial + Ghost'],
                    ['free-practice', 'Free Practice'],
                    ['proving-ground', 'Proving Ground (Physics Test)'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    disabled={netStats.connected}
                    onClick={() => setDraftVenue(v)}
                    style={btnStyle(draftVenue === v, netStats.connected)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {draftVenue !== 'proving-ground' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 8 }}>
                  {TRACK_LIST.map((t) => {
                    const tid = t.def.id as TrackId;
                    const active = draftTrack === tid;
                    return (
                      <div
                        key={tid}
                        onClick={() => setDraftTrack(tid)}
                        style={{
                          ...CARD_STYLE,
                          cursor: 'pointer',
                          borderColor: active ? '#38bdf8' : 'rgba(148, 163, 184, 0.22)',
                          background: active ? 'rgba(14, 165, 233, 0.16)' : 'rgba(15, 23, 42, 0.85)',
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 800, color: active ? '#38bdf8' : '#f8fafc' }}>
                          {t.def.name}
                        </div>
                        <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 2 }}>{t.def.subtitle}</div>
                        <div className="mono" style={{ fontSize: 10.5, color: '#cbd5e1', marginTop: 6 }}>
                          {Math.round(t.totalLengthM)} m · {t.def.theme.toUpperCase()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ ...CARD_STYLE, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>Weather:</span>
                  {(['dry', 'damp', 'wet'] as WeatherCondition[]).map((w) => (
                    <button key={w} onClick={() => setDraftWeather(w)} style={btnStyle(draftWeather === w)}>
                      {w.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>Laps:</span>
                  {[3, 5, 8].map((l) => (
                    <button key={l} onClick={() => setDraftLaps(l)} style={btnStyle(draftLaps === l)}>
                      {l}
                    </button>
                  ))}
                </div>
                {draftVenue === 'quick-race' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ fontSize: 11, color: '#94a3b8' }}>AI:</span>
                    {(['easy', 'medium', 'hard', 'pro'] as const).map((d) => (
                      <button key={d} onClick={() => setDraftDiff(d)} style={btnStyle(draftDiff === d)}>
                        {d.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  disabled={netStats.connected}
                  onClick={() => {
                    onStartRaceSession({
                      venue: draftVenue,
                      trackId: draftTrack,
                      weather: draftWeather,
                      laps: draftLaps,
                      aiDifficulty: draftDiff,
                      kartId,
                      startChampionship: false,
                    });
                    onClose();
                  }}
                  style={btnStyle(true, netStats.connected)}
                >
                  Start Session on Track
                </button>
                <button
                  disabled={netStats.connected}
                  onClick={() => {
                    onStartRaceSession({
                      venue: 'quick-race',
                      trackId: 'sunrise-circuit',
                      weather: draftWeather,
                      laps: 3,
                      aiDifficulty: draftDiff,
                      kartId,
                      startChampionship: true,
                    });
                    onClose();
                  }}
                  style={btnStyle(false, netStats.connected)}
                >
                  <IconTrophy size={14} color="#facc15" /> Start 4-Track Championship
                </button>
              </div>
            </>
          )}

          {openTab === 'garage' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 8 }}>
                {KART_IDS.map((id) => {
                  const cfg = KART_CONFIGS[id];
                  const active = id === kartId;
                  return (
                    <div
                      key={id}
                      onClick={() => !netStats.connected && onChangeKart(id, 0)}
                      style={{
                        ...CARD_STYLE,
                        cursor: netStats.connected ? 'not-allowed' : 'pointer',
                        borderColor: active ? '#38bdf8' : 'rgba(148, 163, 184, 0.22)',
                        background: active ? 'rgba(14, 165, 233, 0.16)' : 'rgba(15, 23, 42, 0.85)',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 800, color: active ? '#38bdf8' : '#f8fafc' }}>
                        {cfg.name}
                      </div>
                      <div style={{ fontSize: 10.5, color: '#94a3b8' }}>{cfg.subtitle}</div>
                      <div className="mono" style={{ fontSize: 10.5, color: '#cbd5e1', marginTop: 6 }}>
                        {cfg.chassisMassKg + cfg.driverMassKg} kg ·{' '}
                        {cfg.drivetrainType === 'sequential'
                          ? '6-Spd Shifter'
                          : cfg.drivetrainType === 'electric'
                            ? 'Direct EV'
                            : 'Centrifugal'}
                      </div>
                      {active && (
                        <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                          {cfg.liveries.map((liv, idx) => (
                            <button
                              key={liv.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                onChangeKart(id, idx);
                              }}
                              title={liv.name}
                              style={{
                                width: 20,
                                height: 20,
                                borderRadius: 99,
                                border: idx === liveryIdx ? '2px solid #fff' : '1px solid rgba(255,255,255,0.35)',
                                background: liv.primaryHex,
                                cursor: 'pointer',
                              }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: '#38bdf8' }}>
                    Chassis & Setup Sliders ({KART_CONFIGS[kartId].name})
                  </span>
                  <button onClick={onResetTuning} style={btnStyle(false)}>
                    Reset Default Setup
                  </button>
                </div>

                {hoveredTooltip && (
                  <div style={{ fontSize: 11, color: '#bae6fd', background: 'rgba(14,165,233,0.12)', padding: '5px 8px', borderRadius: 6 }}>
                    {hoveredTooltip}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                  {TUNING_DESCRIPTORS.map((desc) => {
                    const disabledBrake =
                      desc.key === 'brakeBiasFront' && !KART_CONFIGS[kartId].hasFrontBrakes;
                    const val = tuning[desc.key];
                    const dispVal =
                      desc.key === 'brakeBiasFront' ? `${Math.round(val * 100)}%` : `${val.toFixed(desc.step < 0.1 ? 2 : 1)} ${desc.unit}`;
                    return (
                      <label
                        key={desc.key}
                        onMouseEnter={() => setHoveredTooltip(desc.tooltip)}
                        onClick={() => setHoveredTooltip(desc.tooltip)}
                        style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, opacity: disabledBrake ? 0.45 : 1 }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>{desc.label}</span>
                          <span className="mono" style={{ color: '#38bdf8' }}>
                            {disabledBrake ? 'Rear Only' : dispVal}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={desc.min}
                          max={desc.max}
                          step={desc.step}
                          disabled={disabledBrake}
                          value={val}
                          onChange={(e) =>
                            onChangeTuning({
                              ...tuning,
                              [desc.key]: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {openTab === 'multiplayer' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {/* Mandatory Driver Name Gate */}
              <div style={{ ...CARD_STYLE, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>
                    Your Driver Name <span style={{ color: '#ef4444' }}>*</span>
                  </span>
                  <input
                    value={playerName}
                    maxLength={18}
                    placeholder="Enter your name (required)"
                    disabled={netStats.connected}
                    onChange={(e) => {
                      setNameError(null);
                      onChangePlayerName(e.target.value);
                    }}
                    style={{
                      background: '#0f172a',
                      color: '#f8fafc',
                      border: nameError ? '1px solid #ef4444' : '1px solid rgba(56, 189, 248, 0.45)',
                      borderRadius: 6,
                      padding: '6px 10px',
                      fontSize: 12.5,
                      width: 190,
                    }}
                  />
                </div>
                {netStats.connected ? (
                  <button onClick={onDisconnectOnline} style={btnStyle(false)}>
                    Leave Room ({netStats.roomId})
                  </button>
                ) : (
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>
                    Max {MAX_ROOM_PLAYERS} human racers · No AI bots
                  </span>
                )}
              </div>

              {nameError && (
                <div style={{ fontSize: 11.5, color: '#f87171', padding: '0 4px', fontWeight: 600 }}>
                  {nameError}
                </div>
              )}

              {!netStats.connected && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {/* 2 Clear Options: Create Room vs Join Room */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button
                      onClick={() => setMpMode('create')}
                      style={{
                        ...btnStyle(mpMode === 'create'),
                        justifyContent: 'center',
                        padding: '10px 12px',
                        fontSize: 13,
                      }}
                    >
                      1. Create Room (Host)
                    </button>
                    <button
                      onClick={() => setMpMode('join')}
                      style={{
                        ...btnStyle(mpMode === 'join'),
                        justifyContent: 'center',
                        padding: '10px 12px',
                        fontSize: 13,
                      }}
                    >
                      2. Join Room (Code)
                    </button>
                  </div>

                  {mpMode === 'create' ? (
                    <div style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontSize: 12, color: '#38bdf8', fontWeight: 700 }}>
                        Host Customizations (Track, Laps, Conditions & Your Kart)
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {TRACK_LIST.map((t) => (
                          <button
                            key={t.def.id}
                            onClick={() => setDraftTrack(t.def.id as TrackId)}
                            style={btnStyle(draftTrack === t.def.id)}
                          >
                            {t.def.name}
                          </button>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Laps:</span>
                          {[3, 5, 8].map((l) => (
                            <button key={l} onClick={() => setDraftLaps(l)} style={btnStyle(draftLaps === l)}>
                              {l}
                            </button>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Conditions:</span>
                          {(['dry', 'damp', 'wet'] as WeatherCondition[]).map((w) => (
                            <button key={w} onClick={() => setDraftWeather(w)} style={btnStyle(draftWeather === w)}>
                              {w.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Your Kart:</span>
                        {KART_IDS.map((id) => (
                          <button key={id} onClick={() => setMpKart(id)} style={btnStyle(mpKart === id)}>
                            {KART_CONFIGS[id].name}
                          </button>
                        ))}
                      </div>
                      <button
                        disabled={mpBusy}
                        onClick={() => {
                          if (playerName.trim().length < 2) {
                            setNameError('Please enter your Driver Name (at least 2 characters) before creating a room.');
                            return;
                          }
                          onCreateOnlineRoom({
                            trackId: draftTrack,
                            laps: draftLaps,
                            weather: draftWeather,
                            kartId: mpKart,
                          });
                        }}
                        style={{
                          ...btnStyle(true, mpBusy),
                          justifyContent: 'center',
                          padding: '9px 14px',
                          background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
                        }}
                      >
                        {mpBusy ? 'Creating Room...' : 'Create Room & Generate Code'}
                      </button>
                    </div>
                  ) : (
                    <div style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontSize: 12, color: '#38bdf8', fontWeight: 700 }}>
                        Join Friend&apos;s Room (Select Code & Kart)
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>Room Code:</span>
                        <input
                          value={roomInput}
                          onChange={(e) => onChangeRoomInput(e.target.value.toUpperCase().slice(0, 6))}
                          placeholder="e.g. K7P2QX"
                          className="mono"
                          style={{
                            background: '#0f172a',
                            color: '#f8fafc',
                            border: '1px solid rgba(56, 189, 248, 0.45)',
                            borderRadius: 6,
                            padding: '6px 10px',
                            fontSize: 14,
                            fontWeight: 700,
                            letterSpacing: '0.12em',
                            width: 120,
                          }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Your Kart:</span>
                        {KART_IDS.map((id) => (
                          <button key={id} onClick={() => setMpKart(id)} style={btnStyle(mpKart === id)}>
                            {KART_CONFIGS[id].name}
                          </button>
                        ))}
                      </div>
                      <button
                        disabled={mpBusy}
                        onClick={() => {
                          if (playerName.trim().length < 2) {
                            setNameError('Please enter your Driver Name (at least 2 characters) before joining.');
                            return;
                          }
                          if (roomInput.trim().length < 4) {
                            setNameError('Enter the 6-character Room Code from the room creator.');
                            return;
                          }
                          onJoinOnlineRoom({ kartId: mpKart });
                        }}
                        style={{
                          ...btnStyle(true, mpBusy),
                          justifyContent: 'center',
                          padding: '9px 14px',
                          background: 'linear-gradient(135deg, #22c55e, #0ea5e9)',
                        }}
                      >
                        {mpBusy ? 'Connecting to Room...' : 'Join Room'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {netStats.lastError && (
                <div style={{ fontSize: 11.5, color: '#f87171', padding: '4px 8px', background: 'rgba(127, 29, 29, 0.45)', borderRadius: 6 }}>
                  {netStats.lastError}
                </div>
              )}

              {netStats.connected && roomState && (() => {
                const everyoneReady = roomState.players.every((p) => p.ready);
                const readyCount = roomState.players.filter((p) => p.ready).length;
                const canHostStart =
                  roomState.players.length >= 2 ? everyoneReady : true;
                return (
                  <div style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div className="mono" style={{ fontSize: 13 }}>
                        ROOM <strong style={{ color: '#38bdf8' }}>{roomState.roomId}</strong> ·{' '}
                        {roomState.phase.toUpperCase()} · {roomState.players.length}/{MAX_ROOM_PLAYERS} RACERS · RTT {netStats.rttMs} ms
                      </div>
                      {inviteUrl && (
                        <button
                          onClick={() => {
                            navigator.clipboard?.writeText(inviteUrl);
                            setCopiedLink(true);
                            setTimeout(() => setCopiedLink(false), 1800);
                          }}
                          style={btnStyle(copiedLink)}
                        >
                          {copiedLink ? 'Link Copied!' : `Copy Invite ?room=${roomState.roomId}`}
                        </button>
                      )}
                    </div>

                    {/* Players List */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 6 }}>
                      {roomState.players.map((p) => (
                        <div
                          key={p.id}
                          style={{
                            padding: '6px 9px',
                            borderRadius: 7,
                            background: 'rgba(2, 6, 23, 0.65)',
                            border: `1px solid ${p.ready ? 'rgba(74,222,128,0.55)' : 'rgba(148,163,184,0.22)'}`,
                            fontSize: 11.5,
                            display: 'flex',
                            justifyContent: 'space-between',
                          }}
                        >
                          <span>
                            {p.isHost ? '★ ' : ''}
                            <strong>{p.name}</strong> ({KART_CONFIGS[p.kartId]?.name})
                          </span>
                          <span style={{ color: !p.connected ? '#facc15' : p.ready ? '#4ade80' : '#94a3b8', fontWeight: 700 }}>
                            {!p.connected ? 'REJOIN' : p.ready ? 'READY ✓' : 'WAIT'}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Creator Customizations OR Guest Read-Only Settings */}
                    {amHost ? (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button
                          disabled={roomState.phase !== 'lobby'}
                          onClick={() => {
                            const tracks: RoomTrackId[] = ['sunrise-circuit', 'neon-warehouse', 'harbor-night', 'ridgeline-run'];
                            const next = tracks[(tracks.indexOf(roomState.settings.trackId) + 1) % tracks.length]!;
                            onLobbyHostSettings({ trackId: next });
                          }}
                          style={btnStyle(false, roomState.phase !== 'lobby')}
                        >
                          Track: {roomState.settings.trackId}
                        </button>
                        <button
                          disabled={roomState.phase !== 'lobby'}
                          onClick={() => {
                            const opts = [3, 5, 8];
                            const next = opts[(opts.indexOf(roomState.settings.laps) + 1) % opts.length]!;
                            onLobbyHostSettings({ laps: next });
                          }}
                          style={btnStyle(false, roomState.phase !== 'lobby')}
                        >
                          Laps: {roomState.settings.laps}
                        </button>
                        <button
                          disabled={roomState.phase !== 'lobby'}
                          onClick={() => {
                            const nextW: WeatherCondition =
                              roomState.settings.weather === 'dry' ? 'damp' : roomState.settings.weather === 'damp' ? 'wet' : 'dry';
                            onLobbyHostSettings({ weather: nextW });
                          }}
                          style={btnStyle(false, roomState.phase !== 'lobby')}
                        >
                          Conditions: {roomState.settings.weather.toUpperCase()}
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: '#cbd5e1' }}>
                        <span style={{ padding: '4px 8px', background: '#0f172a', borderRadius: 6 }}>
                          Track: <strong>{roomState.settings.trackId}</strong>
                        </span>
                        <span style={{ padding: '4px 8px', background: '#0f172a', borderRadius: 6 }}>
                          Laps: <strong>{roomState.settings.laps}</strong>
                        </span>
                        <span style={{ padding: '4px 8px', background: '#0f172a', borderRadius: 6 }}>
                          Conditions: <strong>{roomState.settings.weather.toUpperCase()}</strong>
                        </span>
                      </div>
                    )}

                    {/* Player Kart Picker inside Lobby (available to all players) */}
                    {roomState.phase === 'lobby' && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: 11.5, color: '#94a3b8' }}>Select Kart:</span>
                        {KART_IDS.map((id) => (
                          <button
                            key={id}
                            onClick={() => onLobbyChangeKart(id)}
                            style={btnStyle((myPlayer?.kartId ?? kartId) === id)}
                          >
                            {KART_CONFIGS[id].name}
                          </button>
                        ))}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {roomState.phase === 'lobby' && (
                        <>
                          <button onClick={onLobbyToggleReady} style={btnStyle(Boolean(myPlayer?.ready))}>
                            {myPlayer?.ready ? 'Ready ✓ (Click to Cancel)' : 'Click Ready'}
                          </button>
                          {amHost && (
                            <button
                              disabled={!canHostStart}
                              onClick={onLobbyStartRace}
                              style={{
                                ...btnStyle(canHostStart, !canHostStart),
                                borderColor: canHostStart ? '#4ade80' : undefined,
                                background: canHostStart ? 'rgba(34,197,94,0.28)' : undefined,
                              }}
                            >
                              {canHostStart
                                ? `Start Match (${readyCount}/${roomState.players.length} Ready)`
                                : `Waiting for Ready (${readyCount}/${roomState.players.length})`}
                            </button>
                          )}
                          {!amHost && (
                            <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
                              Waiting for host to start the match...
                            </span>
                          )}
                        </>
                      )}
                      {roomState.phase !== 'lobby' && (
                        <button onClick={onClose} style={btnStyle(true)}>
                          Enter Live Race View
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {openTab === 'records' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                Personal Best Lap Times & 20 Hz Ghosts (Physics v{PHYSICS_VERSION})
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                {TRACK_LIST.map((t) => (
                  <div key={t.def.id} style={CARD_STYLE}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: '#38bdf8', marginBottom: 4 }}>
                      {t.def.name}
                    </div>
                    {KART_IDS.map((kid) => {
                      const rec = loadSavedGhost(t.def.id, kid);
                      return (
                        <div
                          key={kid}
                          className="mono"
                          style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '2px 0' }}
                        >
                          <span style={{ color: '#cbd5e1' }}>{KART_CONFIGS[kid].name}</span>
                          <span style={{ color: rec ? '#4ade80' : '#64748b' }}>
                            {rec ? formatLapTimeMs(rec.lapTimeMs) : '--:--.---'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}

          {openTab === 'settings' && (
            <div style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button onClick={onToggleQuality} style={btnStyle(quality === 'high')}>
                  Graphics: {quality.toUpperCase()}
                </button>
                <button onClick={onToggleComfort} style={btnStyle(comfortMode)}>
                  Motion Comfort: {comfortMode ? 'ON' : 'OFF'}
                </button>
                <button onClick={onToggleAudio} style={btnStyle(!audioMuted)}>
                  <IconSound muted={audioMuted} size={14} /> Audio: {audioMuted ? 'MUTED' : 'ON'}
                </button>
                <button onClick={onToggleTouch} style={btnStyle(touchEnabled)}>
                  <IconTouch size={14} /> Touch Controls: {touchEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                Gamepad / Steering Wheel:{' '}
                <strong style={{ color: gamepadConnectedName ? '#4ade80' : '#94a3b8' }}>
                  {gamepadConnectedName ?? 'Not detected (plug USB wheel/pad & press any button)'}
                </strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Steering Sensitivity</span>
                    <span className="mono" style={{ color: '#38bdf8' }}>{steerSensitivity.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1.5}
                    step={0.05}
                    value={steerSensitivity}
                    onChange={(e) => onChangeSteerSensitivity(Number(e.target.value))}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Wheel/Pad Deadzone</span>
                    <span className="mono" style={{ color: '#38bdf8' }}>{Math.round(steerDeadzone * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.0}
                    max={0.2}
                    step={0.01}
                    value={steerDeadzone}
                    onChange={(e) => onChangeSteerDeadzone(Number(e.target.value))}
                  />
                </label>
              </div>

              {/* Hand-Gesture Computer Vision & Custom ML Lab */}
              <div
                style={{
                  marginTop: 6,
                  paddingTop: 10,
                  borderTop: '1px solid rgba(148, 163, 184, 0.2)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: '#38bdf8' }}>
                    Hand-Gesture Computer Vision & Custom ML
                  </span>
                  <span style={{ fontSize: 10.5, color: '#4ade80' }}>
                    Privacy: 100% on-device (no video uploaded)
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button onClick={onToggleCv} style={btnStyle(cvEnabled)}>
                    <IconWebcam size={14} /> {cvEnabled ? 'Webcam CV: ON' : 'Enable Webcam Steering'}
                  </button>
                  <button onClick={onOpenCvCalibration} style={btnStyle(false)}>
                    Calibrate & Tune CV Wheel
                  </button>
                  <button
                    onClick={() => {
                      cvBridge.updateSettings({
                        filterPreset:
                          cvBridge.settings.filterPreset === 'balanced'
                            ? 'smooth'
                            : cvBridge.settings.filterPreset === 'smooth'
                              ? 'unfiltered'
                              : 'balanced',
                      });
                      bumpCvUi((n) => n + 1);
                    }}
                    style={btnStyle(cvBridge.settings.filterPreset !== 'unfiltered')}
                  >
                    Filter: {cvBridge.settings.filterPreset.toUpperCase()}
                  </button>
                  <button
                    onClick={() => {
                      cvBridge.updateSettings({
                        classifierMode: cvBridge.settings.classifierMode === 'mlp' ? 'rule' : 'mlp',
                      });
                      bumpCvUi((n) => n + 1);
                    }}
                    style={btnStyle(cvBridge.settings.classifierMode === 'mlp')}
                  >
                    Classifier: {cvBridge.settings.classifierMode.toUpperCase()}
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6, fontSize: 11 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    Lighting Condition
                    <select
                      value={cvBridge.recorder.getMeta().lighting}
                      onChange={(e) => {
                        cvBridge.recorder.setMeta({ lighting: e.target.value as LightingCondition });
                        bumpCvUi((n) => n + 1);
                      }}
                      style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)', borderRadius: 6, padding: '4px 6px' }}
                    >
                      <option value="daylight">Daylight</option>
                      <option value="indoor_warm">Indoor Warm</option>
                      <option value="low_light">Low Light</option>
                      <option value="backlit">Backlit</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    Hand Size
                    <select
                      value={cvBridge.recorder.getMeta().handSize}
                      onChange={(e) => {
                        cvBridge.recorder.setMeta({ handSize: e.target.value as HandSizeTag });
                        bumpCvUi((n) => n + 1);
                      }}
                      style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)', borderRadius: 6, padding: '4px 6px' }}
                    >
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    Camera Height
                    <select
                      value={cvBridge.recorder.getMeta().cameraHeight}
                      onChange={(e) => {
                        cvBridge.recorder.setMeta({ cameraHeight: e.target.value as CameraHeightTag });
                        bumpCvUi((n) => n + 1);
                      }}
                      style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid rgba(148,163,184,0.3)', borderRadius: 6, padding: '4px 6px' }}
                    >
                      <option value="eye_level">Eye Level</option>
                      <option value="low_laptop">Low Laptop</option>
                      <option value="high_desk">High Desk</option>
                    </select>
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    onClick={() => cvBridge.recorder.downloadJsonl()}
                    disabled={cvBridge.recorder.getCounts().total === 0}
                    style={btnStyle(false, cvBridge.recorder.getCounts().total === 0)}
                  >
                    Export Dataset JSONL ({cvBridge.recorder.getCounts().total})
                  </button>
                  <button
                    onClick={() => cvBridge.metrics.downloadCsv()}
                    disabled={cvBridge.metrics.getSummary().sampleCount === 0}
                    style={btnStyle(false, cvBridge.metrics.getSummary().sampleCount === 0)}
                  >
                    Export Ablation CSV ({cvBridge.metrics.getSummary().sampleCount})
                  </button>
                  <label style={{ ...btnStyle(false), cursor: 'pointer' }}>
                    Load Trained MLP JSON
                    <input
                      type="file"
                      accept=".json"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const parsed = JSON.parse(await f.text()) as ExportedMlpWeights;
                          cvBridge.loadCustomMlpWeights(parsed);
                          setCvWeightMsg(`Loaded Colab MLP (${parsed.architecture.join('-')})`);
                        } catch {
                          setCvWeightMsg('Invalid MLP weights JSON');
                        }
                      }}
                    />
                  </label>
                  {cvWeightMsg && (
                    <span className="mono" style={{ fontSize: 10.5, color: '#4ade80' }}>
                      {cvWeightMsg}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
