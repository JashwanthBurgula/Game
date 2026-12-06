import React, { useMemo } from 'react';
import type { CompiledTrack, Vec3 } from '@apex/shared';

interface MinimapProps {
  track: CompiledTrack;
  playerPos: Vec3;
  ghostPos?: Vec3 | null;
  remotePositions?: Vec3[];
}

export const Minimap: React.FC<MinimapProps> = React.memo(({
  track,
  playerPos,
  ghostPos,
  remotePositions = [],
}) => {
  const { pathD, sfPt, project } = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of track.samples) {
      if (s.pos.x < minX) minX = s.pos.x;
      if (s.pos.x > maxX) maxX = s.pos.x;
      if (s.pos.z < minZ) minZ = s.pos.z;
      if (s.pos.z > maxZ) maxZ = s.pos.z;
    }
    const pad = 16;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const size = 112;
    const scale = (size - pad * 2) / Math.max(spanX, spanZ);
    const offX = (size - spanX * scale) * 0.5;
    const offZ = (size - spanZ * scale) * 0.5;

    const proj = (x: number, z: number): [number, number] => [
      offX + (x - minX) * scale,
      offZ + (z - minZ) * scale,
    ];

    const pts: string[] = [];
    for (let i = 0; i < track.samples.length; i += 6) {
      const p = track.samples[i]!.pos;
      const [sx, sy] = proj(p.x, p.z);
      pts.push(`${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`);
    }
    pts.push('Z');

    const sf = track.samples[0]!.pos;
    return { pathD: pts.join(' '), sfPt: proj(sf.x, sf.z), project: proj };
  }, [track]);

  const [px, py] = project(playerPos.x, playerPos.z);
  const gPt = ghostPos ? project(ghostPos.x, ghostPos.z) : null;

  return (
    <div
      style={{
        width: 112,
        height: 112,
        borderRadius: 12,
        background: 'rgba(8, 13, 24, 0.78)',
        backdropFilter: 'blur(8px)',
        border: '1px solid rgba(148, 163, 184, 0.22)',
        boxShadow: '0 6px 20px rgba(0,0,0,0.4)',
      }}
    >
      <svg width={112} height={112} viewBox="0 0 112 112">
        <path d={pathD} fill="none" stroke="rgba(148, 163, 184, 0.45)" strokeWidth="6" strokeLinejoin="round" />
        <path d={pathD} fill="none" stroke="#e2e8f0" strokeWidth="2.4" strokeLinejoin="round" />
        <circle cx={sfPt[0]} cy={sfPt[1]} r="3" fill="#f8fafc" />
        {gPt && <circle cx={gPt[0]} cy={gPt[1]} r="3.5" fill="#38bdf8" opacity="0.75" />}
        {remotePositions.map((rp, idx) => {
          const [rx, ry] = project(rp.x, rp.z);
          return <circle key={idx} cx={rx} cy={ry} r="3.5" fill="#f97316" stroke="#fff" strokeWidth="1" />;
        })}
        <circle cx={px} cy={py} r="4.5" fill="#22c55e" stroke="#ffffff" strokeWidth="1.4" />
      </svg>
    </div>
  );
});
