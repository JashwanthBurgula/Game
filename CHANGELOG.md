# Changelog

## [0.1.0] - Phase 1: Physics Prototype & Proving Ground
### Added
- Monorepo setup (`npm workspaces`, strict TypeScript, ESLint, Vitest).
- `/packages/shared` deterministic 120 Hz vehicle dynamics (`Pacejka` Magic Formula with load sensitivity & friction-ellipse combined slip, solid rear axle + chassis-flex caster jacking inside-rear wheel lift, Ackermann + speed-sensitive steering, centrifugal/sequential/electric drivetrains, rear-only & 4-wheel hydraulic brakes, aero drag & slipstream).
- All 4 kart classes (`rookie-rental`, `junior-sprint`, `pro-shifter-kz`, `volt-ekart`) calibrated and verified against numerical Section 4.9 targets.
- Automated physics verification suite (`/packages/shared/tests/physics.test.ts`) passing all 7 tests (free fall, coasting, 4-kart accel & top speed, dry/wet/grass braking, skidpad 1.1–1.6 g + inside rear lift, 1200-tick Rapier determinism, and 300 ms rewind fidelity).
- `/apps/client` Three.js WebGL2 Proving Ground with stylized-realistic PBR karts, surface strips (dry, wet, kerb, grass, gravel, skidpad), smooth keyboard ramping, and responsive live F3 telemetry overlay.
- Implicit tire-stiffness wheel-spin damping (`I_eff = I + dt * kSlip`) eliminating low-speed front-wheel Euler oscillation.
- Documentation: `docs/tuning_notes.md`, `docs/KNOWN_ISSUES.md`, `ASSETS_LICENSE.md`.
