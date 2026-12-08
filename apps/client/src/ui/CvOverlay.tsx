import React, { useEffect, useRef, useState } from 'react';
import { controls, type GestureLabel } from '../input/controls.js';
import type { GestureVisionBridge } from '../input/gesture.js';

const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface CvOverlayProps {
  bridge: GestureVisionBridge;
  onOpenCalibration: () => void;
  onDisableCv: () => void;
}

export const CvOverlay: React.FC<CvOverlayProps> = ({
  bridge,
  onOpenCalibration,
  onDisableCv,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [expandedTools, setExpandedTools] = useState(false);
  const [recLabel, setRecLabel] = useState<GestureLabel | null>(bridge.recorder.getRecordingLabel());
  const [, forceRefresh] = useState(0);

  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;
    let lastUiSyncMs = 0;

    const renderOverlay = (now: number) => {
      rafId = requestAnimationFrame(renderOverlay);
      if (now - lastDrawMs < 40) return; // Cap debug canvas at ~24 Hz
      lastDrawMs = now;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const video = bridge.getVideoElement();
      const mirror = bridge.settings.mirrorWebcam;

      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        ctx.save();
        if (mirror) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, 0, 0, w, h);
        ctx.restore();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.28)';
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          controls.cvInitializing ? 'Loading MediaPipe WASM...' : 'Waiting for camera frame',
          w / 2,
          h / 2
        );
      }

      // Draw 21-point hand skeletons
      const hands = controls.handLandmarks;
      const strokeColor =
        controls.gestureState === 'closed_fist'
          ? '#ef4444'
          : controls.gestureState === 'open_palm'
            ? '#22c55e'
            : controls.gestureState === 'pinch'
              ? '#fbbf24'
              : '#38bdf8';

      for (const hand of hands) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2;
        for (const [aIdx, bIdx] of HAND_CONNECTIONS) {
          const a = hand[aIdx];
          const b = hand[bIdx];
          if (!a || !b) continue;
          const ax = (mirror ? 1 - a.x : a.x) * w;
          const ay = a.y * h;
          const bx = (mirror ? 1 - b.x : b.x) * w;
          const by = b.y * h;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
        ctx.fillStyle = '#f8fafc';
        for (let i = 0; i < hand.length; i++) {
          const p = hand[i]!;
          const px = (mirror ? 1 - p.x : p.x) * w;
          const py = p.y * h;
          ctx.beginPath();
          ctx.arc(px, py, i === 0 || i === 4 || i === 8 ? 3 : 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw wrist-to-wrist virtual steering bar & angle readout
      if (hands.length >= 2) {
        const w0 = hands[0]![0]!;
        const w1 = hands[1]![0]!;
        ctx.strokeStyle = controls.nitroTriggered ? '#c084fc' : '#f8fafc';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo((mirror ? 1 - w0.x : w0.x) * w, w0.y * h);
        ctx.lineTo((mirror ? 1 - w1.x : w1.x) * w, w1.y * h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Steering arc bar at bottom of webcam view
      const arcCx = w * 0.5;
      const barY = h - 10;
      ctx.fillStyle = 'rgba(15,23,42,0.85)';
      ctx.fillRect(14, barY - 4, w - 28, 7);
      const rawX = arcCx + controls.rawNormalizedSteer * (w * 0.38);
      const filtX = arcCx + controls.filteredSteer * (w * 0.38);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(rawX - 2, barY - 5, 4, 9);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(filtX - 4, barY - 6, 8, 11);

      if (now - lastUiSyncMs >= 160) {
        lastUiSyncMs = now;
        forceRefresh((n) => (n + 1) % 10000);
      }
    };

    rafId = requestAnimationFrame(renderOverlay);
    return () => cancelAnimationFrame(rafId);
  }, [bridge]);

  const counts = bridge.recorder.getCounts();
  const summary = bridge.metrics.getSummary();

  const toggleRecord = (lbl: GestureLabel) => {
    const next = recLabel === lbl ? null : lbl;
    bridge.recorder.setRecordingLabel(next);
    setRecLabel(next);
  };

  return (
    <div
      className="mono"
      style={{
        position: 'fixed',
        bottom: 'max(14px, env(safe-area-inset-bottom))',
        left: 'max(12px, env(safe-area-inset-left))',
        width: 248,
        background: 'rgba(8, 13, 24, 0.88)',
        backdropFilter: 'blur(12px)',
        border: controls.drowsyAlert
          ? '1px solid #ef4444'
          : controls.nitroTriggered
            ? '1px solid #c084fc'
            : '1px solid rgba(56, 189, 248, 0.35)',
        borderRadius: 12,
        padding: 8,
        color: '#f8fafc',
        fontSize: 10.5,
        zIndex: 24,
        boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <span style={{ fontWeight: 700, color: '#38bdf8' }}>
          CV · {controls.handsDetected}H ({bridge.getDelegateInfo().split(' ')[0]})
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            onClick={onOpenCalibration}
            style={{
              background: 'rgba(56, 189, 248, 0.18)',
              border: '1px solid rgba(56, 189, 248, 0.5)',
              color: '#e0f2fe',
              borderRadius: 5,
              padding: '2px 6px',
              fontSize: 9.5,
              cursor: 'pointer',
            }}
          >
            Calibrate
          </button>
          <button
            onClick={() => setExpandedTools((v) => !v)}
            style={{
              background: 'rgba(30, 41, 59, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              color: '#cbd5e1',
              borderRadius: 5,
              padding: '2px 6px',
              fontSize: 9.5,
              cursor: 'pointer',
            }}
          >
            {expandedTools ? 'Less' : 'ML'}
          </button>
          <button
            onClick={onDisableCv}
            style={{
              background: 'rgba(239, 68, 68, 0.18)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              color: '#fecaca',
              borderRadius: 5,
              padding: '2px 5px',
              fontSize: 9.5,
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        </div>
      </div>

      <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', marginBottom: 6 }}>
        <canvas ref={canvasRef} width={232} height={140} style={{ width: '100%', height: 'auto', display: 'block' }} />
        {controls.calibrating && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(14, 165, 233, 0.32)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 12,
            }}
          >
            HOLD WHEEL NEUTRAL {Math.round(controls.calibrationProgress * 100)}%
          </div>
        )}
        {controls.drowsyAlert && (
          <div
            style={{
              position: 'absolute',
              top: 6,
              left: 6,
              right: 6,
              background: 'rgba(220, 38, 38, 0.92)',
              padding: '3px 6px',
              borderRadius: 5,
              fontWeight: 800,
              textAlign: 'center',
            }}
          >
            EYES CLOSED · STAY ALERT!
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, fontSize: 10 }}>
        <div>STATE: <strong style={{ color: '#4ade80' }}>{controls.gestureState.toUpperCase()}</strong></div>
        <div>ANG: <strong>{controls.rawSteerAngleDeg.toFixed(1)}°</strong></div>
        <div>
          LAT: <strong style={{ color: controls.totalLatencyMs < 100 ? '#4ade80' : '#fbbf24' }}>
            {controls.totalLatencyMs.toFixed(0)} ms
          </strong> ({controls.inferMs.toFixed(0)}m)
        </div>
        <div>CV: <strong>{controls.cvFps.toFixed(0)} Hz</strong> · {bridge.settings.filterPreset}</div>
        <div>
          {bridge.settings.classifierMode.toUpperCase()}:{' '}
          <strong>{(controls.mlpConfidence * 100).toFixed(0)}%</strong>
        </div>
        <div>
          EAR: <strong>{controls.earAvg.toFixed(2)}</strong> · JIT -{summary.jitterReductionPct.toFixed(0)}%
        </div>
      </div>

      {expandedTools && (
        <div style={{ marginTop: 7, paddingTop: 7, borderTop: '1px solid rgba(148,163,184,0.2)', display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            <button
              onClick={() =>
                bridge.updateSettings({
                  filterPreset: bridge.settings.filterPreset === 'unfiltered' ? 'balanced' : 'unfiltered',
                })
              }
              style={{
                flex: 1,
                fontSize: 9.5,
                padding: '3px 5px',
                borderRadius: 5,
                cursor: 'pointer',
                background: 'rgba(14,165,233,0.2)',
                border: '1px solid rgba(56,189,248,0.5)',
                color: '#e0f2fe',
              }}
            >
              Filter: {bridge.settings.filterPreset === 'unfiltered' ? 'RAW (Off)' : 'OneEuro'}
            </button>
            <button
              onClick={() =>
                bridge.updateSettings({
                  classifierMode: bridge.settings.classifierMode === 'mlp' ? 'rule' : 'mlp',
                })
              }
              style={{
                flex: 1,
                fontSize: 9.5,
                padding: '3px 5px',
                borderRadius: 5,
                cursor: 'pointer',
                background: 'rgba(168,85,247,0.2)',
                border: '1px solid rgba(192,132,252,0.5)',
                color: '#f3e8ff',
              }}
            >
              Clf: {bridge.settings.classifierMode.toUpperCase()}
            </button>
          </div>

          <div style={{ fontSize: 9.5, color: '#94a3b8' }}>
            Dataset Recorder ({counts.total} samples):
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 3 }}>
            {(['open_palm', 'closed_fist', 'pinch', 'neutral_wheel'] as GestureLabel[]).map((lbl) => (
              <button
                key={lbl}
                onClick={() => toggleRecord(lbl)}
                style={{
                  fontSize: 8.5,
                  padding: '3px 2px',
                  borderRadius: 4,
                  cursor: 'pointer',
                  background: recLabel === lbl ? 'rgba(239,68,68,0.45)' : 'rgba(30,41,59,0.9)',
                  border: recLabel === lbl ? '1px solid #ef4444' : '1px solid rgba(148,163,184,0.28)',
                  color: '#f8fafc',
                }}
              >
                {lbl === 'open_palm' ? 'PALM' : lbl === 'closed_fist' ? 'FIST' : lbl === 'pinch' ? 'PINCH' : 'WHEEL'}
                <div>{counts[lbl]}</div>
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 4 }}>
            <button
              onClick={() => bridge.recorder.downloadJsonl()}
              disabled={counts.total === 0}
              style={{
                flex: 1,
                fontSize: 9.5,
                padding: '3px 5px',
                borderRadius: 5,
                cursor: counts.total > 0 ? 'pointer' : 'not-allowed',
                background: 'rgba(34,197,94,0.2)',
                border: '1px solid rgba(74,222,128,0.45)',
                color: '#dcfce7',
              }}
            >
              Export JSONL
            </button>
            <button
              onClick={() => bridge.metrics.downloadCsv()}
              disabled={summary.sampleCount === 0}
              style={{
                flex: 1,
                fontSize: 9.5,
                padding: '3px 5px',
                borderRadius: 5,
                cursor: summary.sampleCount > 0 ? 'pointer' : 'not-allowed',
                background: 'rgba(56,189,248,0.2)',
                border: '1px solid rgba(56,189,248,0.45)',
                color: '#e0f2fe',
              }}
            >
              Study CSV
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
