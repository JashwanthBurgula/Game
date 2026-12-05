# Physics Tuning Notes (`physicsVersion: 1.0.0`)

## Phase 1 Calibration Summary
- **Fixed Step**: `120 Hz` (`dt = 1/120 s`), gravity `9.81 m/s²`, air density `1.225 kg/m³`.
- **Tire Model (`pacejka.ts`)**:
  - Load sensitivity exponent `-0.12` to `-0.15` around nominal `420 N` wheel load.
  - Longitudinal `C_lon` capped at `1.38` and lateral `C_lat` capped at `1.42` so post-peak slip retains realistic ~82% sliding grip instead of collapsing excessively.
  - Combined slip uses normalized `kappa / 0.14` and `tan(alpha) / 0.16` inside a friction ellipse.
- **Solid Rear Axle & Chassis-Flex Inside Rear Lift**:
  - `RL` and `RR` share one `rearAxleOmega` state; without inside-rear unloading, rear track speed differential generates opposing yaw torque (mid-corner understeer).
  - Caster jacking + chassis torsional flex (`jackHeightM`) lifts the inside rear wheel mount vertically by up to ~15–20 mm at peak steer/lateral G, unloading the inside rear wheel (`RR` or `RL` -> `0 N`) and restoring sharp apex bite (`1.10–1.60 g`).
- **Kart Class Calibration (all 4 validated in `packages/shared/tests/physics.test.ts`)**:
  - **Rookie Rental (GT-Pod)**: 165 kg total, governed 4-stroke, centrifugal clutch (`2100–2900 RPM`), rear-only brake (`245 Nm`), top speed `~60 km/h`, `0–50 km/h` `~5.4 s`.
  - **Junior Sprint (Superkart)**: 150 kg total, 2-stroke (`12,800 RPM` redline), centrifugal clutch (`4200–6200 RPM`), rear-only brake (`250 Nm`), top speed `~85 km/h`, `0–80 km/h` `~6.1 s`.
  - **Pro Shifter KZ (Aero-Apex)**: 175 kg total, 6-speed sequential (`[2.25, 1.84, 1.54, 1.33, 1.19, 1.11] * 4.95`), launch clutch (`5800–8800 RPM`), 4-wheel hydraulic brakes (`62/38` bias), top speed `~125 km/h`, `0–100 km/h` `~4.1 s`.
  - **Volt E-Kart (Volt-Racer)**: 190 kg total, direct-drive EV (`38 Nm` peak, `9.5 Nm` lift-off regen), 4-wheel brakes (`58/42` bias), top speed `~90 km/h`, `0–80 km/h` `~3.8 s`.
- **Rewind / Rapier Query Pipeline Note**:
  - Restoring a kart snapshot via `setKartState()` must call `propagateModifiedBodyPositionsToColliders()`, `updateSceneQueries()`, and a zero-timestep `world.step()` refresh so Rapier's query BVH and world-space inverse inertia tensor match the restored pose immediately.
