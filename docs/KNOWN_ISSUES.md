# Known Issues

## Phase 1 — Physics Prototype
- **No audio yet**: Procedural Web Audio engine/tire synthesis is scheduled for Phase 2.
- **No helmet visor frame / digital cockpit dash yet**: Phase 1 renders the 1:1 steering wheel, gloved hands, nose cone, and front tires in driver-eye view plus chase/orbit debug cameras (`V`); full helmet visor, rain droplets, and cockpit dash display arrive in Phase 2.
- **Rewind precision across long horizons**: `setKartState()` triggers a 1-ULP `f32` quaternion re-normalization in Rapier's `setRotation()`, causing `< 1 cm` position divergence over 300 ms during chaotic wheelspin; Phase 1.5 smooth exponential reconciliation (`14 Hz`) absorbs this invisibly.
- **No track kerbs collision height**: Proving ground surface strips are flat planes with surface-type material multipliers; 3D extruded kerb physics bumps and spline track geometry arrive in Phase 3.
