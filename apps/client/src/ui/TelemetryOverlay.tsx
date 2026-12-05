import React from 'react';
import {
  KART_CONFIGS,
  KART_IDS,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
  type ReconciliationMetrics,
} from '@apex/shared';
import type { NetStats } from '../net/clientNet.js';
import {
  IconCamera,
  IconGauge,
  IconNetwork,
  IconReset,
  IconSteeringWheel,
  IconTouch,
} from './Icons.js';

export type Phase1CameraMode = 'driver' | 'chase' | 'orbit';

interface TelemetryOverlayProps {
  visible: boolean;
  kartId: KartClassId;
  cameraMode: Phase1CameraMode;
  fps: number;
  telemetry: KartTelemetry | null;
  input: KartInput;
  netStats: NetStats;
  reconcileMetrics: ReconciliationMetrics;
  netemEnabled: boolean;
  touchEnabled: boolean;
  roomInput: string;
  onChangeRoomInput: (val: string) => void;
  onToggleNetem: () => void;
  onToggleTouch: () => void;
  onToggleTelemetry: () => void;
  onConnectOnline: () => void;
  onDisconnectOnline: () => void;
  onSelectKart: (id: KartClassId) => void;
  onCycleCamera: () => void;
  onReset: () => void;
}

export const TelemetryOverlay: React.FC<TelemetryOverlayProps> = ({
  visible,
  kartId,
  cameraMode,
  fps,
  telemetry,
  input,
  netStats,
  reconcileMetrics,
  netemEnabled,
  touchEnabled,
  roomInput,
  onChangeRoomInput,
  onToggleNetem,
  onToggleTouch,
  onToggleTelemetry,
  onConnectOnline,
  onDisconnectOnline,
  onSelectKart,
  onCycleCamera,
  onReset,
}) => {
  const cfg = KART_CONFIGS[kartId];
  const rpmPct = telemetry ? Math.min(100, (telemetry.rpm / cfg.redlineRpm) * 100) : 0;

  return (
    <>
      {/* Top-Left Compact Control Bar (Mobile & Desktop friendly) */}
      <div
        style={{
          position: 'fixed',
          top: 'max(10px, env(safe-area-inset-top))',
          left: 'max(10px, env(safe-area-inset-left))',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          background: 'rgba(8, 13, 24, 0.84)',
          backdropFilter: 'blur(12px)',
          border: '1px solid rgba(148, 163, 184, 0.22)',
          borderRadius: 12,
          padding: '10px 12px',
          width: 'min(420px, calc(100vw - 20px))',
          maxWidth: visible ? 'min(420px, calc(50vw - 16px))' : 'min(420px, calc(100vw - 20px))',
          boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconSteeringWheel size={20} color="#38bdf8" />
            <div>
              <div style={{ fontSize: 10, letterSpacing: '0.1em', color: '#38bdf8', fontWeight: 700 }}>
                APEX KART SIM
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{cfg.name}</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="mono" style={{ fontSize: 11, color: fps >= 58 ? '#4ade80' : '#facc15' }}>
              {fps} FPS
            </span>
            <button
              onClick={onToggleTouch}
              title="Toggle Mobile Touch Controls"
              style={{
                padding: '5px 7px',
                borderRadius: 7,
                border: touchEnabled ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                background: touchEnabled ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.7)',
                color: '#e2e8f0',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <IconTouch size={15} />
            </button>
            <button
              onClick={onToggleTelemetry}
              title="Toggle F3 Telemetry"
              style={{
                padding: '5px 7px',
                borderRadius: 7,
                border: visible ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                background: visible ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.7)',
                color: '#e2e8f0',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              <IconGauge size={15} />
              F3
            </button>
          </div>
        </div>

        {/* Kart Class Switcher */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {KART_IDS.map((id) => {
            const active = id === kartId;
            return (
              <button
                key={id}
                onClick={() => onSelectKart(id)}
                disabled={netStats.connected}
                style={{
                  padding: '4px 8px',
                  fontSize: 11,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: active ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.22)',
                  background: active ? 'rgba(56, 189, 248, 0.22)' : 'rgba(15, 23, 42, 0.7)',
                  color: active ? '#e0f2fe' : '#cbd5e1',
                  opacity: netStats.connected && !active ? 0.45 : 1,
                  cursor: netStats.connected ? 'not-allowed' : 'pointer',
                }}
              >
                {KART_CONFIGS[id].name}
              </button>
            );
          })}
        </div>

        {/* Camera & Reset Row */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 11 }}>
          <button
            onClick={onCycleCamera}
            style={{
              padding: '4px 8px',
              borderRadius: 6,
              border: '1px solid rgba(148,163,184,0.25)',
              background: 'rgba(30, 41, 59, 0.85)',
              color: '#e2e8f0',
              cursor: 'pointer',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <IconCamera size={14} />
            {cameraMode.toUpperCase()}
          </button>
          <button
            onClick={onReset}
            disabled={netStats.connected}
            style={{
              padding: '4px 8px',
              borderRadius: 6,
              border: '1px solid rgba(148,163,184,0.25)',
              background: 'rgba(30, 41, 59, 0.85)',
              color: '#e2e8f0',
              opacity: netStats.connected ? 0.45 : 1,
              cursor: netStats.connected ? 'not-allowed' : 'pointer',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <IconReset size={14} />
            Reset
          </button>

          {/* Phase 1.5 Online Slice Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            <input
              value={roomInput}
              onChange={(e) => onChangeRoomInput(e.target.value.toUpperCase().slice(0, 6))}
              disabled={netStats.connected}
              placeholder="ROOM"
              className="mono"
              style={{
                width: 64,
                padding: '4px 6px',
                borderRadius: 6,
                border: '1px solid rgba(148,163,184,0.3)',
                background: 'rgba(15,23,42,0.9)',
                color: '#f8fafc',
                fontSize: 11,
                fontWeight: 700,
              }}
            />
            <button
              onClick={onToggleNetem}
              disabled={netStats.connected}
              title="Simulate 150 ms RTT + 2% Packet Loss"
              style={{
                padding: '4px 7px',
                borderRadius: 6,
                border: netemEnabled ? '1px solid #f59e0b' : '1px solid rgba(148,163,184,0.25)',
                background: netemEnabled ? 'rgba(245, 158, 11, 0.2)' : 'rgba(30,41,59,0.7)',
                color: netemEnabled ? '#fde68a' : '#94a3b8',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: netStats.connected ? 'not-allowed' : 'pointer',
              }}
            >
              150ms/2%
            </button>
            <button
              onClick={netStats.connected ? onDisconnectOnline : onConnectOnline}
              style={{
                padding: '4px 9px',
                borderRadius: 6,
                border: netStats.connected ? '1px solid #ef4444' : '1px solid #22c55e',
                background: netStats.connected ? 'rgba(239,68,68,0.22)' : 'rgba(34,197,94,0.22)',
                color: netStats.connected ? '#fecaca' : '#bbf7d0',
                cursor: 'pointer',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <IconNetwork size={14} />
              {netStats.connected ? 'Leave' : 'Join Online'}
            </button>
          </div>
        </div>

        {/* Network & Reconciliation Readout when Online */}
        {(netStats.connected || netStats.lastError) && (
          <div
            className="mono"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: 10.5,
              padding: '5px 8px',
              borderRadius: 6,
              background: 'rgba(15, 23, 42, 0.8)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              color: netStats.lastError ? '#f87171' : '#e2e8f0',
            }}
          >
            {netStats.lastError ? (
              <span>{netStats.lastError}</span>
            ) : (
              <>
                <span>ROOM: <b style={{ color: '#38bdf8' }}>{netStats.roomId}</b></span>
                <span>RTT: <b style={{ color: netStats.rttMs > 180 ? '#facc15' : '#4ade80' }}>{netStats.rttMs}ms</b></span>
                <span>REMOTES: <b>{netStats.remoteCount}</b></span>
                <span>
                  ERR: <b style={{ color: reconcileMetrics.lastPosErrorM > 0.15 ? '#f87171' : '#4ade80' }}>
                    {reconcileMetrics.lastPosErrorM.toFixed(3)}m
                  </b> (max {reconcileMetrics.maxPosErrorM.toFixed(3)}m)
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Top-Right Telemetry Matrix (F3) */}
      {visible && telemetry && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            top: 'max(10px, env(safe-area-inset-top))',
            right: 'max(10px, env(safe-area-inset-right))',
            width: 'min(440px, calc(50vw - 16px))',
            background: 'rgba(8, 13, 24, 0.86)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
            borderRadius: 12,
            padding: '10px 12px',
            fontSize: 11,
            boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
            zIndex: 20,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontWeight: 700, color: '#38bdf8' }}>F3 TELEMETRY</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {telemetry.insideRearLift && (
                <span
                  style={{
                    background: 'rgba(251, 191, 36, 0.22)',
                    color: '#fbbf24',
                    border: '1px solid #fbbf24',
                    padding: '1px 6px',
                    borderRadius: 4,
                    fontWeight: 700,
                    fontSize: 10,
                  }}
                >
                  REAR LIFT
                </span>
              )}
              {telemetry.revLimiterActive && (
                <span
                  style={{
                    background: 'rgba(239, 68, 68, 0.25)',
                    color: '#f87171',
                    border: '1px solid #ef4444',
                    padding: '1px 6px',
                    borderRadius: 4,
                    fontWeight: 700,
                    fontSize: 10,
                  }}
                >
                  LIMITER
                </span>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: 6,
              marginBottom: 8,
              paddingBottom: 6,
              borderBottom: '1px solid rgba(148,163,184,0.16)',
            }}
          >
            <div>
              <div style={{ color: '#94a3b8', fontSize: 9.5 }}>SPEED</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{telemetry.speedKmh.toFixed(1)}</div>
            </div>
            <div>
              <div style={{ color: '#94a3b8', fontSize: 9.5 }}>RPM / GEAR</div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {Math.round(telemetry.rpm)}
                <span style={{ color: '#38bdf8', fontSize: 13, marginLeft: 3 }}>
                  {cfg.drivetrainType === 'sequential' ? `G${telemetry.gear}` : 'DD'}
                </span>
              </div>
              <div style={{ height: 3, background: '#1e293b', borderRadius: 2, marginTop: 2 }}>
                <div
                  style={{
                    width: `${rpmPct}%`,
                    height: '100%',
                    borderRadius: 2,
                    background: rpmPct > 92 ? '#ef4444' : rpmPct > 75 ? '#f59e0b' : '#38bdf8',
                  }}
                />
              </div>
            </div>
            <div>
              <div style={{ color: '#94a3b8', fontSize: 9.5 }}>G-FORCE</div>
              <div style={{ fontSize: 12, fontWeight: 700 }}>
                {telemetry.latG >= 0 ? '+' : ''}
                {telemetry.latG.toFixed(2)}g
              </div>
              <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                {telemetry.lonG >= 0 ? '+' : ''}
                {telemetry.lonG.toFixed(2)}g
              </div>
            </div>
            <div>
              <div style={{ color: '#94a3b8', fontSize: 9.5 }}>STEER</div>
              <div style={{ fontSize: 12, fontWeight: 700 }}>
                {telemetry.steerAngleDeg >= 0 ? '+' : ''}
                {telemetry.steerAngleDeg.toFixed(1)}°
              </div>
              <div style={{ fontSize: 10.5, color: '#94a3b8' }}>
                {Math.round(telemetry.brakeBiasFront * 100)}/{Math.round((1 - telemetry.brakeBiasFront) * 100)}
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 9.5, color: '#94a3b8' }}>GAS {Math.round(input.throttle * 100)}%</div>
              <div style={{ height: 4, background: '#1e293b', borderRadius: 2 }}>
                <div style={{ width: `${input.throttle * 100}%`, height: '100%', background: '#22c55e', borderRadius: 2 }} />
              </div>
            </div>
            <div>
              <div style={{ fontSize: 9.5, color: '#94a3b8' }}>BRK {Math.round(input.brake * 100)}%</div>
              <div style={{ height: 4, background: '#1e293b', borderRadius: 2 }}>
                <div style={{ width: `${input.brake * 100}%`, height: '100%', background: '#ef4444', borderRadius: 2 }} />
              </div>
            </div>
            <div>
              <div style={{ fontSize: 9.5, color: '#94a3b8' }}>STR {input.steer.toFixed(2)}</div>
              <div style={{ position: 'relative', height: 4, background: '#1e293b', borderRadius: 2 }}>
                <div
                  style={{
                    position: 'absolute',
                    left: `${50 + input.steer * 45}%`,
                    transform: 'translateX(-50%)',
                    width: 7,
                    height: 4,
                    background: '#38bdf8',
                    borderRadius: 2,
                  }}
                />
              </div>
            </div>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
            <thead>
              <tr style={{ color: '#94a3b8', textAlign: 'right', borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
                <th style={{ textAlign: 'left', paddingBottom: 3 }}>WHL</th>
                <th>LOAD</th>
                <th>SLIP</th>
                <th>KAP</th>
                <th>FLAT</th>
                <th>FLON</th>
                <th>TMP</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.wheels.map((w) => (
                <tr
                  key={w.name}
                  style={{
                    textAlign: 'right',
                    color: w.normalLoadN < 15 ? '#fbbf24' : '#e2e8f0',
                    borderBottom: '1px solid rgba(148,163,184,0.08)',
                  }}
                >
                  <td style={{ textAlign: 'left', fontWeight: 700, padding: '2px 0' }}>{w.name}</td>
                  <td>{w.normalLoadN.toFixed(0)}</td>
                  <td>{w.slipAngleDeg.toFixed(1)}°</td>
                  <td>{w.slipRatio.toFixed(2)}</td>
                  <td>{w.latForceN.toFixed(0)}</td>
                  <td>{w.lonForceN.toFixed(0)}</td>
                  <td>{w.tempC.toFixed(0)}°</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};
