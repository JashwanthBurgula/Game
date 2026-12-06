import React, { useRef } from 'react';
import { IconArrowLeft, IconArrowRight } from './Icons.js';

export interface TouchInputState {
  steer: number; // -1..+1
  throttle: number; // 0..1
  brake: number; // 0..1
  shiftUp: boolean;
  shiftDown: boolean;
}

interface TouchControlsProps {
  visible: boolean;
  isSequential: boolean;
  touchStateRef: React.MutableRefObject<TouchInputState>;
}

export const TouchControls: React.FC<TouchControlsProps> = React.memo(({
  visible,
  isSequential,
  touchStateRef,
}) => {
  const activeButtons = useRef<Record<string, boolean>>({});

  if (!visible) return null;

  const updateState = () => {
    const b = activeButtons.current;
    const left = b.left ? 1 : 0;
    const right = b.right ? 1 : 0;
    touchStateRef.current.steer = right - left;
    touchStateRef.current.throttle = b.throttle ? 1 : 0;
    touchStateRef.current.brake = b.brake ? 1 : 0;
    touchStateRef.current.shiftUp = Boolean(b.shiftUp);
    touchStateRef.current.shiftDown = Boolean(b.shiftDown);
  };

  const bindPad = (key: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeButtons.current[key] = true;
      updateState();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      activeButtons.current[key] = false;
      updateState();
    },
    onPointerCancel: () => {
      activeButtons.current[key] = false;
      updateState();
    },
  });

  const padStyle = (accent: string, w = 74, h = 74): React.CSSProperties => ({
    width: w,
    height: h,
    borderRadius: 18,
    background: 'rgba(10, 16, 30, 0.72)',
    backdropFilter: 'blur(8px)',
    border: `2px solid ${accent}`,
    color: '#f8fafc',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '0.06em',
    touchAction: 'none',
    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    cursor: 'pointer',
  });

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 25,
      }}
    >
      {/* Bottom-Left Steering Paddles */}
      <div
        style={{
          position: 'absolute',
          left: 'max(14px, env(safe-area-inset-left))',
          bottom: 'max(16px, env(safe-area-inset-bottom))',
          display: 'flex',
          gap: 12,
          pointerEvents: 'auto',
        }}
      >
        <button {...bindPad('left')} aria-label="Steer Left" style={padStyle('rgba(56, 189, 248, 0.65)')}>
          <IconArrowLeft size={28} />
        </button>
        <button {...bindPad('right')} aria-label="Steer Right" style={padStyle('rgba(56, 189, 248, 0.65)')}>
          <IconArrowRight size={28} />
        </button>
      </div>

      {/* Bottom-Right Pedals & Optional Sequential Shifter */}
      <div
        style={{
          position: 'absolute',
          right: 'max(14px, env(safe-area-inset-right))',
          bottom: 'max(16px, env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 10,
          pointerEvents: 'auto',
        }}
      >
        {isSequential && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button {...bindPad('shiftDown')} style={padStyle('rgba(148, 163, 184, 0.55)', 60, 44)}>
              DN
            </button>
            <button {...bindPad('shiftUp')} style={padStyle('rgba(251, 191, 36, 0.75)', 60, 44)}>
              UP
            </button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
          <button {...bindPad('brake')} style={padStyle('rgba(239, 68, 68, 0.8)', 68, 74)}>
            BRAKE
          </button>
          <button {...bindPad('throttle')} style={padStyle('rgba(34, 197, 94, 0.85)', 80, 96)}>
            GAS
          </button>
        </div>
      </div>
    </div>
  );
});
