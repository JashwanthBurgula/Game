import { describe, expect, it } from 'vitest';
import {
  MAX_ROOM_PLAYERS,
  RemoteKartInterpolator,
  SUNRISE_CIRCUIT,
  createInitialDrivetrainState,
  KART_CONFIGS,
  packKartState,
  unpackKartState,
} from '@apex/shared';

describe('6-Player Multiplayer Grid & Smooth Hermite Interpolation', () => {
  it('supports 6 human players with non-overlapping staggered grid poses', () => {
    expect(MAX_ROOM_PLAYERS).toBe(6);
    const poses = Array.from({ length: MAX_ROOM_PLAYERS }, (_, i) => SUNRISE_CIRCUIT.getGridPose(i));
    for (let i = 0; i < poses.length; i++) {
      for (let j = i + 1; j < poses.length; j++) {
        const a = poses[i]!.pos;
        const b = poses[j]!.pos;
        const dist = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        expect(dist).toBeGreaterThan(2.5);
      }
    }
  });

  it('interpolates curved trajectories smoothly via velocity-guided Hermite spline', () => {
    const interp = new RemoteKartInterpolator();
    const cfg = KART_CONFIGS['rookie-rental'];

    const mkState = (x: number, z: number, vx: number, vz: number) =>
      unpackKartState(
        packKartState('p2', 'rookie-rental', {
          pos: { x, y: 0.25, z },
          rot: { x: 0, y: 0, z: 0, w: 1 },
          linvel: { x: vx, y: 0, z: vz },
          angvel: { x: 0, y: 0, z: 0 },
          steerAngleRad: 0.1,
          prevLatG: 0.5,
          drivetrain: createInitialDrivetrainState(cfg),
          wheelCompression: [0, 0, 0, 0],
          wheelSpinAngle: [0, 0, 0, 0],
          wheelTempC: [25, 25, 25, 25],
          wheelWear: [0, 0, 0, 0],
          prevShiftUp: false,
          prevShiftDown: false,
        })
      );

    interp.pushSnapshot(1000, 1000, [mkState(0, 0, 0, -10)]);
    interp.pushSnapshot(1050, 1050, [mkState(0.2, -0.5, 4, -9.2)]);
    interp.pushSnapshot(1100, 1100, [mkState(0.5, -0.95, 7, -7)]);

    // Sample midpoint between 1000 and 1050 (accounting for initial ~70-82ms buffer delay)
    const samples = interp.sampleAll(1120);
    expect(samples).toHaveLength(1);
    const s = samples[0]!;
    expect(Number.isFinite(s.pos.x)).toBe(true);
    expect(Number.isFinite(s.pos.z)).toBe(true);
    expect(s.pos.z).toBeLessThan(0);
    expect(s.pos.z).toBeGreaterThan(-0.95);
  });
});
