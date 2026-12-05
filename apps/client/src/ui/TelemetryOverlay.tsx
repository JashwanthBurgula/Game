import React from 'react';
import {
  KART_CONFIGS,
  KART_IDS,
  type KartClassId,
  type KartInput,
  type KartTelemetry,
} from '@apex/shared';

export type Phase1CameraMode = 'driver' | 'chase' | 'orbit';

interface TelemetryOverlayProps {
  visible: boolean;
  kartId: KartClassId;
  cameraMode: Phase1CameraMode;
  fps: number;
  telemetry: KartTelemetry | null;
  input: KartInput;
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
  onSelectKart,
  onCycleCamera,
  onReset,
}) => {
  const cfg = KART_CONFIGS[kartId];

  if (!visible || !telemetry) {
    return (
      <div
        style={{
          position: 'fixed',
          top: 12,
          right: 14,
          background: 'rgba(10, 15, 28, 0.72)',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: 8,
          padding: '6px 12px',
          fontSize: 12,
        }}
        className="mono"
      >
        F3: Debug HUD · {fps} FPS
      </div>
    );
  }

  const rpmPct = Math.min(100, (telemetry.rpm / cfg.redlineRpm) * 100);

  return (
    <>
      {/* Top-Left Compact Control & Kart Selector Bar */}
      <div
        style={{
          position: 'fixed',
          top: 14,
          left: 14,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          background: 'rgba(8, 13, 24, 0.84)',
          backdropFilter: 'blur(10px)',
          border: '1px solid rgba(148, 163, 184, 0.22)',
          borderRadius: 10,
          padding: '10px 12px',
          width: 'min(410px, calc(50vw - 20px))',
          boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontSize: 11, letterSpacing: '0.1em', color: '#38bdf8', fontWeight: 700 }}>
              PHASE 1 PROVING GROUND
            </div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{cfg.name}</div>
          </div>
          <div className="mono" style={{ fontSize: 12, color: fps >= 58 ? '#4ade80' : '#facc15' }}>
            {fps} FPS · 120 Hz
          </div>
        </div>

        {/* Kart Class Switcher */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {KART_IDS.map((id) => {
            const active = id === kartId;
            return (
              <button
                key={id}
                onClick={() => onSelectKart(id)}
                style={{
                  padding: '5px 9px',
                  fontSize: 11,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: active ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.25)',
                  background: active ? 'rgba(56, 189, 248, 0.2)' : 'rgba(15, 23, 42, 0.7)',
                  color: active ? '#e0f2fe' : '#cbd5e1',
                  cursor: 'pointer',
                }}
              >
                {KART_CONFIGS[id].name}
              </button>
            );
          })}
        </div>

        {/* Camera & Reset Controls */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11 }}>
          <button
            onClick={onCycleCamera}
            style={{
              padding: '4px 9px',
              borderRadius: 6,
              border: '1px solid rgba(148,163,184,0.25)',
              background: 'rgba(30, 41, 59, 0.8)',
              color: '#e2e8f0',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Cam [V]: {cameraMode.toUpperCase()}
          </button>
          <button
            onClick={onReset}
            style={{
              padding: '4px 9px',
              borderRadius: 6,
              border: '1px solid rgba(148,163,184,0.25)',
              background: 'rgba(30, 41, 59, 0.8)',
              color: '#e2e8f0',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Reset [R]
          </button>
          <span style={{ color: '#94a3b8' }}>
            WASD/Arrows · Shift/Q Gears · F3 HUD
          </span>
        </div>

        {/* Proving Ground Guide */}
        <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
          Right: <span style={{ color: '#f87171' }}>Kerb (+7m)</span> &{' '}
          <span style={{ color: '#38bdf8' }}>Wet Strip (+14m)</span> · Far Right:{' '}
          <span style={{ color: '#fbbf24' }}>Skidpad (65m)</span> · Left:{' '}
          <span style={{ color: '#4ade80' }}>Grass</span> &{' '}
          <span style={{ color: '#d6d3d1' }}>Gravel</span>
        </div>
      </div>

      {/* Top-Right F3 4-Wheel Physics Telemetry Matrix */}
      <div
        className="mono"
        style={{
          position: 'fixed',
          top: 14,
          right: 14,
          width: 'min(450px, calc(50vw - 20px))',
          background: 'rgba(8, 13, 24, 0.86)',
          backdropFilter: 'blur(10px)',
          border: '1px solid rgba(148, 163, 184, 0.22)',
          borderRadius: 10,
          padding: '12px 14px',
          fontSize: 11,
          boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
          <span style={{ fontWeight: 700, color: '#38bdf8' }}>F3 VEHICLE TELEMETRY</span>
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
                }}
              >
                INSIDE REAR LIFT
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
                }}
              >
                REV LIMIT
              </span>
            )}
          </div>
        </div>

        {/* Primary Numbers */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: 8,
            marginBottom: 10,
            paddingBottom: 8,
            borderBottom: '1px solid rgba(148,163,184,0.16)',
          }}
        >
          <div>
            <div style={{ color: '#94a3b8', fontSize: 10 }}>SPEED</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{telemetry.speedKmh.toFixed(1)}</div>
            <div style={{ color: '#64748b', fontSize: 10 }}>km/h</div>
          </div>
          <div>
            <div style={{ color: '#94a3b8', fontSize: 10 }}>RPM / GEAR</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>
              {Math.round(telemetry.rpm)}
              <span style={{ color: '#38bdf8', fontSize: 14, marginLeft: 4 }}>
                {cfg.drivetrainType === 'sequential' ? `G${telemetry.gear}` : 'DD'}
              </span>
            </div>
            <div style={{ height: 4, background: '#1e293b', borderRadius: 2, marginTop: 3 }}>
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
            <div style={{ color: '#94a3b8', fontSize: 10 }}>G-FORCE</div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>
              Lat {telemetry.latG >= 0 ? '+' : ''}
              {telemetry.latG.toFixed(2)}g
            </div>
            <div style={{ fontSize: 12, color: '#cbd5e1' }}>
              Lon {telemetry.lonG >= 0 ? '+' : ''}
              {telemetry.lonG.toFixed(2)}g
            </div>
          </div>
          <div>
            <div style={{ color: '#94a3b8', fontSize: 10 }}>BIAS / STEER</div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>
              {Math.round(telemetry.brakeBiasFront * 100)}/{Math.round((1 - telemetry.brakeBiasFront) * 100)}
            </div>
            <div style={{ fontSize: 12, color: '#cbd5e1' }}>
              {telemetry.steerAngleDeg >= 0 ? '+' : ''}
              {telemetry.steerAngleDeg.toFixed(1)}°
            </div>
          </div>
        </div>

        {/* Input Bars */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>THROTTLE {Math.round(input.throttle * 100)}%</div>
            <div style={{ height: 5, background: '#1e293b', borderRadius: 3 }}>
              <div style={{ width: `${input.throttle * 100}%`, height: '100%', background: '#22c55e', borderRadius: 3 }} />
            </div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>BRAKE {Math.round(input.brake * 100)}%</div>
            <div style={{ height: 5, background: '#1e293b', borderRadius: 3 }}>
              <div style={{ width: `${input.brake * 100}%`, height: '100%', background: '#ef4444', borderRadius: 3 }} />
            </div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>STEER CMD {input.steer.toFixed(2)}</div>
            <div style={{ position: 'relative', height: 5, background: '#1e293b', borderRadius: 3 }}>
              <div
                style={{
                  position: 'absolute',
                  left: `${50 + input.steer * 45}%`,
                  transform: 'translateX(-50%)',
                  width: 8,
                  height: 5,
                  background: '#38bdf8',
                  borderRadius: 2,
                }}
              />
            </div>
          </div>
        </div>

        {/* 4-Wheel Matrix */}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10.5 }}>
          <thead>
            <tr style={{ color: '#94a3b8', textAlign: 'right', borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
              <th style={{ textAlign: 'left', paddingBottom: 4 }}>WHL</th>
              <th>LOAD</th>
              <th>SLIP°</th>
              <th>KAPPA</th>
              <th>F_LAT</th>
              <th>F_LON</th>
              <th>TEMP</th>
              <th>SURF</th>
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
                <td style={{ textAlign: 'left', fontWeight: 700, padding: '3px 0' }}>{w.name}</td>
                <td>{w.normalLoadN.toFixed(0)}N</td>
                <td>{w.slipAngleDeg.toFixed(1)}°</td>
                <td>{w.slipRatio.toFixed(2)}</td>
                <td>{w.latForceN.toFixed(0)}</td>
                <td>{w.lonForceN.toFixed(0)}</td>
                <td>{w.tempC.toFixed(0)}°C</td>
                <td style={{ color: '#94a3b8' }}>{w.surface.slice(0, 6)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
