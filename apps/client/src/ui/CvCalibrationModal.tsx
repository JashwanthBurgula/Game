import React, { useState } from 'react';
import { controls, type CvSettings } from '../input/controls.js';
import type { GestureVisionBridge } from '../input/gesture.js';

interface CvCalibrationModalProps {
  open: boolean;
  bridge: GestureVisionBridge;
  onClose: () => void;
}

export const CvCalibrationModal: React.FC<CvCalibrationModalProps> = ({
  open,
  bridge,
  onClose,
}) => {
  const [settings, setSettings] = useState<CvSettings>({ ...bridge.settings });

  if (!open) return null;

  const update = (patch: Partial<CvSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    bridge.updateSettings(patch);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 55,
        background: 'rgba(2, 6, 23, 0.72)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 14,
      }}
    >
      <div
        style={{
          width: 'min(560px, 100%)',
          background: 'rgba(10, 15, 28, 0.96)',
          border: '1px solid rgba(56, 189, 248, 0.4)',
          borderRadius: 14,
          padding: 18,
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxShadow: '0 24px 70px rgba(0,0,0,0.65)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#38bdf8' }}>
              HAND-GESTURE WHEEL CALIBRATION
            </div>
            <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
              100% On-Device MediaPipe + TensorFlow.js — zero webcam frames leave your browser.
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'rgba(30, 41, 59, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#f8fafc',
              borderRadius: 8,
              padding: '5px 10px',
              cursor: 'pointer',
            }}
          >
            Done
          </button>
        </div>

        <div
          style={{
            background: 'rgba(15, 23, 42, 0.85)',
            border: '1px solid rgba(148, 163, 184, 0.22)',
            borderRadius: 10,
            padding: 12,
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          <div><strong>How to drive (Ergonomic Tip: rest elbows on armrests/desk):</strong></div>
          <div>• Hold both hands up gripping an invisible steering wheel and tilt ±{settings.steeringRangeDeg}° to steer.</div>
          <div>• <strong>Open Palms</strong> accelerate · <strong>Closed Fists</strong> brake · <strong>Quick forward push</strong> triggers <strong>NITRO</strong> · <strong>Pinch</strong> sounds Horn (hold 1.3s to reset).</div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() => bridge.triggerCalibration()}
            style={{
              background: 'linear-gradient(135deg, #0ea5e9, #2563eb)',
              border: '1px solid #38bdf8',
              color: '#ffffff',
              fontWeight: 700,
              borderRadius: 9,
              padding: '9px 14px',
              cursor: 'pointer',
              fontSize: 12.5,
            }}
          >
            {controls.calibrating
              ? `Calibrating... ${Math.round(controls.calibrationProgress * 100)}%`
              : 'Run 2-Second Neutral Pose Calibration'}
          </button>
          <span className="mono" style={{ fontSize: 11, color: '#94a3b8' }}>
            Backend: {bridge.getDelegateInfo()} · Raw: {controls.rawSteerAngleDeg.toFixed(1)}°
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <button
            onClick={() => update({ autoThrottle: !settings.autoThrottle })}
            style={{
              textAlign: 'left',
              padding: '8px 10px',
              borderRadius: 8,
              cursor: 'pointer',
              border: settings.autoThrottle ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.3)',
              background: settings.autoThrottle ? 'rgba(14,165,233,0.2)' : 'rgba(15,23,42,0.9)',
              color: '#f8fafc',
              fontSize: 11.5,
            }}
          >
            <strong>Auto-Throttle: {settings.autoThrottle ? 'ON' : 'OFF'}</strong>
            <div style={{ fontSize: 10.5, color: '#94a3b8' }}>Reduces arm fatigue; close fists to brake</div>
          </button>

          <button
            onClick={() => update({ nitroEnabled: !settings.nitroEnabled })}
            style={{
              textAlign: 'left',
              padding: '8px 10px',
              borderRadius: 8,
              cursor: 'pointer',
              border: settings.nitroEnabled ? '1px solid #c084fc' : '1px solid rgba(148,163,184,0.3)',
              background: settings.nitroEnabled ? 'rgba(168,85,247,0.2)' : 'rgba(15,23,42,0.9)',
              color: '#f8fafc',
              fontSize: 11.5,
            }}
          >
            <strong>Push-Hands Nitro: {settings.nitroEnabled ? 'ON' : 'OFF'}</strong>
            <div style={{ fontSize: 10.5, color: '#94a3b8' }}>Surge hands toward cam for boost</div>
          </button>

          <button
            onClick={() => update({ headLookEnabled: !settings.headLookEnabled })}
            style={{
              textAlign: 'left',
              padding: '8px 10px',
              borderRadius: 8,
              cursor: 'pointer',
              border: settings.headLookEnabled ? '1px solid #4ade80' : '1px solid rgba(148,163,184,0.3)',
              background: settings.headLookEnabled ? 'rgba(34,197,94,0.18)' : 'rgba(15,23,42,0.9)',
              color: '#f8fafc',
              fontSize: 11.5,
            }}
          >
            <strong>Face Head-Look + EAR: {settings.headLookEnabled ? 'ON' : 'OFF'}</strong>
            <div style={{ fontSize: 10.5, color: '#94a3b8' }}>Turn head to look & monitor drowsiness</div>
          </button>

          <button
            onClick={() => update({ mirrorWebcam: !settings.mirrorWebcam })}
            style={{
              textAlign: 'left',
              padding: '8px 10px',
              borderRadius: 8,
              cursor: 'pointer',
              border: settings.mirrorWebcam ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.3)',
              background: settings.mirrorWebcam ? 'rgba(14,165,233,0.2)' : 'rgba(15,23,42,0.9)',
              color: '#f8fafc',
              fontSize: 11.5,
            }}
          >
            <strong>Mirror Camera: {settings.mirrorWebcam ? 'MIRRORED' : 'RAW'}</strong>
            <div style={{ fontSize: 10.5, color: '#94a3b8' }}>Natural selfie-wheel steering direction</div>
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
          <label style={{ fontSize: 11 }}>
            Wheel Range: <strong style={{ color: '#38bdf8' }}>±{settings.steeringRangeDeg}°</strong>
            <input
              type="range"
              min={25}
              max={65}
              step={1}
              value={settings.steeringRangeDeg}
              onChange={(e) => update({ steeringRangeDeg: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </label>
          <label style={{ fontSize: 11 }}>
            Dead Zone: <strong style={{ color: '#38bdf8' }}>{settings.deadzoneDeg}°</strong>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={settings.deadzoneDeg}
              onChange={(e) => update({ deadzoneDeg: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </label>
          <label style={{ fontSize: 11 }}>
            Expo Curve: <strong style={{ color: '#38bdf8' }}>{settings.expo.toFixed(2)}</strong>
            <input
              type="range"
              min={1.0}
              max={2.2}
              step={0.05}
              value={settings.expo}
              onChange={(e) => update({ expo: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
