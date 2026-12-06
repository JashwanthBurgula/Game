import React from 'react';

interface HelmetVisorProps {
  visible: boolean;
  comfortVignette: boolean;
  speedKmh: number;
}

export const HelmetVisor: React.FC<HelmetVisorProps> = React.memo(({
  visible,
  comfortVignette,
  speedKmh,
}) => {
  if (!visible) return null;

  const speedPulse = Math.min(0.22, (speedKmh / 130) * 0.14);
  const edgeAlpha = comfortVignette ? 0.55 : 0.28 + speedPulse;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 8,
        background: `radial-gradient(ellipse 88% 78% at 50% 48%, rgba(0,0,0,0) 68%, rgba(4, 8, 18, ${edgeAlpha}) 94%, rgba(2, 6, 14, 0.88) 100%)`,
        boxShadow: 'inset 0 22px 44px rgba(2, 6, 18, 0.72), inset 0 -18px 36px rgba(2, 6, 18, 0.65)',
      }}
    >
      {/* Top Helmet Visor Brow Strip */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: '12%',
          right: '12%',
          height: 14,
          background: 'linear-gradient(180deg, rgba(2,6,18,0.85) 0%, rgba(2,6,18,0) 100%)',
          borderBottomLeftRadius: 24,
          borderBottomRightRadius: 24,
        }}
      />
    </div>
  );
});
