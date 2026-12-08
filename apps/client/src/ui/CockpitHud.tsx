import React, { useState } from 'react';
import {
  KART_CONFIGS,
  KART_IDS,
  formatLapTimeMs,
  type AiDifficulty,
  type CompiledTrack,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
  type LapTimingState,
  type ReconciliationMetrics,
  type SectorStatus,
  type Vec3,
} from '@apex/shared';
import type { NetStats } from '../net/clientNet.js';
import {
  IconCamera,
  IconGauge,
  IconMenu,
  IconNetwork,
  IconReset,
  IconSound,
  IconSteeringWheel,
  IconTouch,
  IconTrack,
  IconWebcam,
} from './Icons.js';
import { Minimap, type MinimapRacerMarker } from './Minimap.js';
import type { InputSource } from '../input/controls.js';

export type CameraMode = 'driver' | 'chase' | 'orbit';
export type VenueMode = 'quick-race' | 'time-trial' | 'free-practice' | 'proving-ground';
export type QualityPreset = 'high' | 'medium';

interface CockpitHudProps {
  venue: VenueMode;
  track: CompiledTrack;
  targetLaps: number;
  playerPos: Vec3;
  ghostPos: Vec3 | null;
  remotePositions: Vec3[];
  remoteRacers?: MinimapRacerMarker[];
  lapTiming: LapTimingState;
  racePos: number;
  totalRacers: number;
  countdownText: string | null;
  f3Visible: boolean;
  kartId: KartClassId;
  aiDifficulty: AiDifficulty;
  quality: QualityPreset;
  cameraMode: CameraMode;
  fps: number;
  telemetry: KartTelemetry | null;
  input: KartInput;
  netStats: NetStats;
  reconcileMetrics: ReconciliationMetrics;
  netemEnabled: boolean;
  touchEnabled: boolean;
  racingLineEnabled: boolean;
  audioMuted: boolean;
  comfortMode: boolean;
  roomInput: string;
  onChangeRoomInput: (val: string) => void;
  onToggleNetem: () => void;
  onToggleTouch: () => void;
  onToggleF3: () => void;
  onToggleRacingLine: () => void;
  onToggleMute: () => void;
  onToggleComfort: () => void;
  onSelectVenue: (v: VenueMode) => void;
  onSelectAiDifficulty: (d: AiDifficulty) => void;
  onToggleQuality: () => void;
  onConnectOnline: () => void;
  onDisconnectOnline: () => void;
  onSelectKart: (id: KartClassId) => void;
  onCycleCamera: () => void;
  onReset: () => void;
  onOpenHub: () => void;
  autoShift: boolean;
  onToggleAutoShift: () => void;
  cvEnabled: boolean;
  cvInitializing: boolean;
  autoAccel: boolean;
  inputSource: InputSource;
  onToggleCv: () => void;
  onToggleAutoAccel: () => void;
}

function sectorColorHex(s: SectorStatus): string {
  if (s === 'purple') return '#c084fc';
  if (s === 'green') return '#4ade80';
  if (s === 'yellow') return '#fbbf24';
  return '#64748b';
}

export const CockpitHud: React.FC<CockpitHudProps> = ({
  venue,
  track,
  targetLaps,
  playerPos,
  ghostPos,
  remotePositions,
  remoteRacers,
  lapTiming,
  racePos,
  totalRacers,
  countdownText,
  f3Visible,
  kartId,
  aiDifficulty,
  quality,
  cameraMode,
  fps,
  telemetry,
  input,
  netStats,
  reconcileMetrics,
  netemEnabled,
  touchEnabled,
  racingLineEnabled,
  audioMuted,
  comfortMode,
  roomInput,
  onChangeRoomInput,
  onToggleNetem,
  onToggleTouch,
  onToggleF3,
  onToggleRacingLine,
  onToggleMute,
  onToggleComfort,
  onSelectVenue,
  onSelectAiDifficulty,
  onToggleQuality,
  onConnectOnline,
  onDisconnectOnline,
  onSelectKart,
  onCycleCamera,
  onReset,
  onOpenHub,
  autoShift,
  onToggleAutoShift,
  cvEnabled,
  cvInitializing,
  autoAccel,
  inputSource,
  onToggleCv,
  onToggleAutoAccel,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const cfg = KART_CONFIGS[kartId];
  const rpmPct = telemetry ? Math.min(100, (telemetry.rpm / cfg.redlineRpm) * 100) : 0;

  const iconBtnStyle = (active = false, disabled = false): React.CSSProperties => ({
    padding: '6px 8px',
    borderRadius: 8,
    border: active ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.22)',
    background: active ? 'rgba(56,189,248,0.22)' : 'rgba(15,23,42,0.78)',
    color: active ? '#e0f2fe' : '#cbd5e1',
    opacity: disabled ? 0.45 : 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 11,
    fontWeight: 700,
  });

  return (
    <>
      {/* TOP-LEFT COMPACT HEADER & ICON BAR */}
      <div
        style={{
          position: 'fixed',
          top: 'max(10px, env(safe-area-inset-top))',
          left: 'max(10px, env(safe-area-inset-left))',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          zIndex: 22,
          maxWidth: 'calc(100vw - 150px)',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            background: 'rgba(8, 13, 24, 0.82)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
            borderRadius: 12,
            padding: '6px 8px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
          }}
        >
          <button onClick={onOpenHub} style={iconBtnStyle(false)} title="Race Hub, Tracks, Garage & Multiplayer">
            <IconMenu size={14} color="#38bdf8" />
            <span>HUB</span>
          </button>

          <button
            onClick={() => setMenuOpen((o) => !o)}
            style={iconBtnStyle(menuOpen)}
            title="Quick Switcher"
          >
            <IconSteeringWheel size={16} color="#38bdf8" />
            <span>{cfg.name}</span>
          </button>

          <button onClick={onCycleCamera} style={iconBtnStyle(cameraMode !== 'driver')} title="Camera [V]">
            <IconCamera size={14} />
            <span>{cameraMode.toUpperCase()}</span>
          </button>

          <button
            onClick={onReset}
            disabled={netStats.connected}
            style={iconBtnStyle(false, netStats.connected)}
            title="Restart / Reset [R]"
          >
            <IconReset size={14} />
          </button>

          {venue !== 'proving-ground' && (
            <button onClick={onToggleRacingLine} style={iconBtnStyle(racingLineEnabled)} title="Racing Line Coach">
              <IconTrack size={14} />
            </button>
          )}

          <button onClick={onToggleMute} style={iconBtnStyle(!audioMuted)} title="Engine Audio">
            <IconSound muted={audioMuted} size={14} />
          </button>

          <button onClick={onToggleTouch} style={iconBtnStyle(touchEnabled)} title="Mobile Touch Controls">
            <IconTouch size={14} />
          </button>

          <button
            onClick={onToggleCv}
            style={{
              ...iconBtnStyle(cvEnabled),
              ...(cvEnabled
                ? { borderColor: '#4ade80', background: 'rgba(34, 197, 94, 0.2)' }
                : {}),
            }}
            title="Hand-Gesture Steering Wheel (Webcam CV)"
          >
            <IconWebcam size={14} color={cvEnabled ? '#4ade80' : 'currentColor'} />
            <span>{cvInitializing ? 'CV...' : cvEnabled ? 'CV ON' : 'CV'}</span>
          </button>

          <button
            onClick={onToggleAutoAccel}
            style={{
              ...iconBtnStyle(autoAccel),
              ...(autoAccel
                ? { borderColor: '#22c55e', background: 'rgba(34, 197, 94, 0.22)', color: '#dcfce7' }
                : {}),
            }}
            title="Auto Acceleration (Steer hands-free; brake/fists slow down)"
          >
            <span>{autoAccel ? 'AUTO GAS: ON' : 'AUTO GAS'}</span>
          </button>

          <button onClick={onToggleF3} style={iconBtnStyle(f3Visible)} title="F3 Telemetry">
            <IconGauge size={14} />
          </button>

          <span className="mono" style={{ fontSize: 11, color: fps >= 55 ? '#4ade80' : '#facc15', padding: '0 4px' }}>
            {fps} FPS
          </span>
        </div>

        {/* COLLAPSIBLE SETUP / RACE / MULTIPLAYER DRAWER */}
        {menuOpen && (
          <div
            style={{
              background: 'rgba(8, 13, 24, 0.93)',
              backdropFilter: 'blur(14px)',
              border: '1px solid rgba(148, 163, 184, 0.24)',
              borderRadius: 12,
              padding: '10px 12px',
              width: 'min(410px, calc(100vw - 24px))',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
              boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
            }}
          >
            {/* Mode / Venue */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              <button
                disabled={netStats.connected}
                onClick={() => onSelectVenue('quick-race')}
                style={iconBtnStyle(venue === 'quick-race', netStats.connected)}
              >
                Quick Race (vs 3 AI)
              </button>
              <button
                disabled={netStats.connected}
                onClick={() => onSelectVenue('time-trial')}
                style={iconBtnStyle(venue === 'time-trial', netStats.connected)}
              >
                Time Trial + Ghost
              </button>
              <button
                disabled={netStats.connected}
                onClick={() => onSelectVenue('proving-ground')}
                style={iconBtnStyle(venue === 'proving-ground', netStats.connected)}
              >
                Proving Ground
              </button>
            </div>

            {/* AI Difficulty when in Quick Race */}
            {venue === 'quick-race' && !netStats.connected && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
                <span style={{ color: '#94a3b8' }}>AI:</span>
                {(['easy', 'medium', 'hard', 'pro'] as AiDifficulty[]).map((d) => (
                  <button
                    key={d}
                    onClick={() => onSelectAiDifficulty(d)}
                    style={iconBtnStyle(aiDifficulty === d)}
                  >
                    {d.toUpperCase()}
                  </button>
                ))}
              </div>
            )}

            {/* Kart Class Selector */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {KART_IDS.map((id) => (
                <button
                  key={id}
                  disabled={netStats.connected}
                  onClick={() => onSelectKart(id)}
                  style={iconBtnStyle(id === kartId, netStats.connected)}
                >
                  {KART_CONFIGS[id].name}
                </button>
              ))}
            </div>

            {/* Graphics Quality, Shifting & Comfort Mode */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 11 }}>
              <button onClick={onToggleQuality} style={iconBtnStyle(quality === 'high')}>
                GFX: {quality.toUpperCase()}
              </button>
              <button onClick={onToggleAutoShift} style={iconBtnStyle(autoShift)}>
                SHIFT: {autoShift ? 'AUTO' : 'MANUAL'}
              </button>
              <button onClick={onToggleComfort} style={iconBtnStyle(comfortMode)}>
                Comfort: {comfortMode ? 'ON' : 'OFF'}
              </button>
              <span style={{ color: '#94a3b8' }}>C: Back · Shift/Q: Gears</span>
            </div>

            {/* Online Room Quick Join */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <input
                value={roomInput}
                onChange={(e) => onChangeRoomInput(e.target.value.toUpperCase().slice(0, 6))}
                disabled={netStats.connected}
                placeholder="ROOM"
                className="mono"
                style={{
                  width: 72,
                  padding: '5px 8px',
                  borderRadius: 7,
                  border: '1px solid rgba(148,163,184,0.3)',
                  background: 'rgba(15,23,42,0.9)',
                  color: '#f8fafc',
                  fontSize: 12,
                  fontWeight: 700,
                }}
              />
              <button
                onClick={onToggleNetem}
                disabled={netStats.connected}
                style={iconBtnStyle(netemEnabled, netStats.connected)}
              >
                150ms/2%
              </button>
              <button
                onClick={netStats.connected ? onDisconnectOnline : onConnectOnline}
                style={{
                  ...iconBtnStyle(netStats.connected),
                  borderColor: netStats.connected ? '#ef4444' : '#22c55e',
                  background: netStats.connected ? 'rgba(239,68,68,0.22)' : 'rgba(34,197,94,0.22)',
                }}
              >
                <IconNetwork size={14} />
                {netStats.connected ? 'Leave Room' : 'Join Online'}
              </button>
            </div>
          </div>
        )}

        {/* Online Status Pill */}
        {(netStats.connected || netStats.lastError) && (
          <div
            className="mono"
            style={{
              display: 'inline-flex',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 10.5,
              padding: '4px 9px',
              borderRadius: 8,
              background: 'rgba(8, 13, 24, 0.84)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              color: netStats.lastError ? '#f87171' : '#e2e8f0',
              width: 'fit-content',
            }}
          >
            {netStats.lastError ? (
              <span>{netStats.lastError}</span>
            ) : (
              <>
                <span>RM: <b style={{ color: '#38bdf8' }}>{netStats.roomId}</b></span>
                <span>RTT: <b style={{ color: netStats.rttMs > 180 ? '#facc15' : '#4ade80' }}>{netStats.rttMs}ms</b></span>
                <span>KART: <b>{netStats.remoteCount + 1}</b></span>
                <span>ERR: <b>{reconcileMetrics.lastPosErrorM.toFixed(3)}m</b></span>
              </>
            )}
          </div>
        )}
      </div>

      {/* LOWER-CENTER COUNTDOWN BANNER (keeps start gantry 100% clear) */}
      {countdownText && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            bottom: '126px',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '8px 24px',
            borderRadius: 12,
            background: 'rgba(8, 13, 24, 0.84)',
            border: `2px solid ${countdownText === 'GO!' ? '#22c55e' : '#ef4444'}`,
            color: countdownText === 'GO!' ? '#4ade80' : '#f8fafc',
            fontSize: 28,
            fontWeight: 900,
            letterSpacing: '0.12em',
            zIndex: 28,
            pointerEvents: 'none',
            boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
          }}
        >
          {countdownText}
        </div>
      )}

      {/* TOP-RIGHT TIMING, POSITION & MINIMAP CLUSTER */}
      <div
        style={{
          position: 'fixed',
          top: 'max(10px, env(safe-area-inset-top))',
          right: 'max(10px, env(safe-area-inset-right))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 8,
          zIndex: 20,
        }}
      >
        {venue !== 'proving-ground' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <div
              className="mono"
              style={{
                background: 'rgba(8, 13, 24, 0.82)',
                backdropFilter: 'blur(10px)',
                border: '1px solid rgba(148, 163, 184, 0.22)',
                borderRadius: 12,
                padding: '8px 11px',
                fontSize: 11,
                minWidth: 168,
                boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <span style={{ color: '#38bdf8', fontWeight: 800 }}>
                  {totalRacers > 1 ? `POS ${racePos}/${totalRacers} · ` : ''}LAP {Math.min(lapTiming.lapNumber, targetLaps)}
                  {venue === 'quick-race' || netStats.connected ? `/${targetLaps}` : ''}
                </span>
                {!lapTiming.lapValid && (
                  <span style={{ color: '#f87171', fontSize: 9.5, fontWeight: 700 }}>OFF-TRACK</span>
                )}
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: '0.02em' }}>
                {formatLapTimeMs(lapTiming.currentLapMs)}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8', marginTop: 3 }}>
                <span>BEST</span>
                <span style={{ color: '#c084fc', fontWeight: 700 }}>{formatLapTimeMs(lapTiming.bestLapMs)}</span>
              </div>
              {lapTiming.liveDeltaMs !== null && (
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    textAlign: 'right',
                    marginTop: 2,
                    color: lapTiming.liveDeltaMs <= 0 ? '#4ade80' : '#f87171',
                  }}
                >
                  {lapTiming.liveDeltaMs <= 0 ? '' : '+'}
                  {(lapTiming.liveDeltaMs / 1000).toFixed(3)}s
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4, marginTop: 6 }}>
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    style={{
                      textAlign: 'center',
                      padding: '2px 0',
                      borderRadius: 4,
                      background: 'rgba(15, 23, 42, 0.85)',
                      borderBottom: `2px solid ${sectorColorHex(lapTiming.sectorColors[i]!)}`,
                      fontSize: 9.5,
                    }}
                  >
                    S{i + 1}
                  </div>
                ))}
              </div>
            </div>

            <Minimap
              track={track}
              playerPos={playerPos}
              ghostPos={ghostPos}
              remotePositions={remotePositions}
              remoteRacers={remoteRacers}
            />
          </div>
        )}

        {/* COLLAPSIBLE F3 TELEMETRY PANEL */}
        {f3Visible && telemetry && (
          <div
            className="mono"
            style={{
              width: 'min(360px, calc(100vw - 20px))',
              background: 'rgba(8, 13, 24, 0.86)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(148, 163, 184, 0.22)',
              borderRadius: 12,
              padding: '9px 11px',
              fontSize: 10.5,
              boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
              <span style={{ fontWeight: 700, color: '#38bdf8' }}>F3 PHYSICS</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {telemetry.insideRearLift && (
                  <span style={{ color: '#fbbf24', fontWeight: 700 }}>REAR LIFT</span>
                )}
                {telemetry.revLimiterActive && (
                  <span style={{ color: '#f87171', fontWeight: 700 }}>LIMITER</span>
                )}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 6 }}>
              <div>G: {telemetry.latG.toFixed(2)} / {telemetry.lonG.toFixed(2)}</div>
              <div>STR: {telemetry.steerAngleDeg.toFixed(1)}°</div>
              <div>BIAS: {Math.round(telemetry.brakeBiasFront * 100)}/{Math.round((1 - telemetry.brakeBiasFront) * 100)}</div>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 9.5 }}>
              <thead>
                <tr style={{ color: '#94a3b8', textAlign: 'right' }}>
                  <th style={{ textAlign: 'left' }}>WHL</th>
                  <th>LOAD</th>
                  <th>SLIP</th>
                  <th>KAP</th>
                  <th>FLAT</th>
                  <th>TMP</th>
                </tr>
              </thead>
              <tbody>
                {telemetry.wheels.map((w) => (
                  <tr
                    key={w.name}
                    style={{ textAlign: 'right', color: w.normalLoadN < 15 ? '#fbbf24' : '#e2e8f0' }}
                  >
                    <td style={{ textAlign: 'left', fontWeight: 700 }}>{w.name}</td>
                    <td>{w.normalLoadN.toFixed(0)}N</td>
                    <td>{w.slipAngleDeg.toFixed(1)}°</td>
                    <td>{w.slipRatio.toFixed(2)}</td>
                    <td>{w.latForceN.toFixed(0)}</td>
                    <td>{w.tempC.toFixed(0)}°</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* BOTTOM-CENTER COMPACT MOTORSPORT CLUSTER */}
      {telemetry && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            bottom: 'max(14px, env(safe-area-inset-bottom))',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            background: 'rgba(8, 13, 24, 0.82)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(148, 163, 184, 0.24)',
            borderRadius: 14,
            padding: '7px 16px',
            boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
            zIndex: 18,
            pointerEvents: 'none',
          }}
        >
          <div style={{ textAlign: 'center', minWidth: 54 }}>
            <div style={{ fontSize: 24, fontWeight: 800, lineHeight: 1 }}>
              {Math.round(telemetry.speedKmh)}
            </div>
            <div style={{ fontSize: 9, color: '#94a3b8' }}>KM/H</div>
          </div>

          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 9,
              background: 'rgba(56, 189, 248, 0.16)',
              border: '1px solid rgba(56, 189, 248, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 17,
              fontWeight: 800,
              color: '#38bdf8',
            }}
          >
            {cfg.drivetrainType === 'sequential' ? telemetry.gear : 'D'}
          </div>

          <div style={{ width: 92 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: '#94a3b8', marginBottom: 3 }}>
              <span>{Math.round(telemetry.rpm)}</span>
              <span>RPM</span>
            </div>
            <div style={{ height: 6, background: '#1e293b', borderRadius: 3, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${rpmPct}%`,
                  height: '100%',
                  background: rpmPct > 92 ? '#ef4444' : rpmPct > 75 ? '#f59e0b' : '#22c55e',
                }}
              />
            </div>
            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
              <div style={{ flex: 1, height: 3, background: '#1e293b', borderRadius: 2 }}>
                <div style={{ width: `${input.brake * 100}%`, height: '100%', background: '#ef4444' }} />
              </div>
              <div style={{ flex: 1, height: 3, background: '#1e293b', borderRadius: 2 }}>
                <div style={{ width: `${input.throttle * 100}%`, height: '100%', background: '#22c55e' }} />
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 4 }}>
              <span
                style={{
                  fontSize: 8.5,
                  fontWeight: 800,
                  color: telemetry.nitroActive ? '#e879f9' : '#38bdf8',
                }}
              >
                {telemetry.nitroActive ? 'NITRO!' : 'N2O'}
              </span>
              <div style={{ flex: 1, height: 3.5, background: '#1e293b', borderRadius: 2, overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${Math.round((telemetry.nitroCharge ?? 1) * 100)}%`,
                    height: '100%',
                    background: telemetry.nitroActive
                      ? 'linear-gradient(90deg, #38bdf8, #d946ef)'
                      : '#0ea5e9',
                  }}
                />
              </div>
              <span style={{ fontSize: 8.5, color: '#94a3b8' }}>
                {inputSource === 'gesture' ? 'CV' : inputSource.toUpperCase().slice(0, 3)}
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
