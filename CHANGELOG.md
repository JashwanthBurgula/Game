# Changelog

## [0.8.0] - 60 FPS Zero-Lag Architecture, GroundSampler Physics & Merged-Draw-Call Overhaul
### Performance & Gameplay Fixes (Diagnosed from `sample1.mp4`)
- **Analytical `GroundSample` + Barrier-Only Rapier Trimesh** (`packages/shared/src/physics/vehicle.ts`, `packages/shared/src/tracks/spline.ts`, `apps/client/src/App.tsx`, `apps/server/src/index.ts`): Replaced 6,400-triangle floor trimesh Rapier BVH raycasts with analytical O(1) `CompiledTrack.sampleGround(x, y, z)` + `buildBarrierTrimesh()`, cutting 3-AI simulation runtime by **6.2x** (`16.85 s -> 2.72 s`), server CPU proportionally, and boot time from >10s down to ~1.6 s.
- **Zero `transmission` Double-Pass & Merged Geometries** (`apps/client/src/render/kartMesh.ts`, `apps/client/src/render/trackScene.ts`): Eliminated `MeshPhysicalMaterial({ transmission })` full double-scene re-render, merged static kart bodywork/wheels/steering meshes & track hills/edge lines/kerbs (`mergeGeometries`), instanced apex cones & MyChron LEDs, switched track scenery `matrixAutoUpdate = false`, removed road `bumpMap` derivative stalls, and restricted real-time shadows (`1024x1024`) to the 4 dynamic karts (`9–13 FPS -> 52–60 FPS` live).
- **True Wall-Clock FPS Meter & Smart Auto-Shift Assist** (`apps/client/src/App.tsx`, `apps/client/src/ui/CockpitHud.tsx`, `apps/client/src/input/keyboard.ts`, `apps/client/src/render/particles.ts`): Measured FPS against true wall-clock `rawDt`, widened frame step cap (`0.05 s`) for `1.0x` real-time pacing, added software-WebGL auto-guard + speed-sensitive steering ramp + zero-allocation idle particles, and enabled Smart Auto-Shift Assist (`SHIFT: AUTO / MANUAL`) with rear wheelspin & speed guards so holding `W` accelerates smoothly `G1 -> G6`.

## [0.7.5] - Zero-Hang Optimization, 60 FPS Rendering Overhaul & Extreme Kart Detailing
### Performance & Stutter Eliminations
- **Zero-Hang Texture Synthesis** (`apps/client/src/render/textures.ts`): Replaced ~45,500 per-pixel synchronous `ctx.fillRect()` canvas calls on boot/track switch with single-pass `ImageData` pixel-buffer generation + singleton caching (`< 8 ms` startup vs ~1.5 s hang).
- **3.2x Faster Spline Surface Lookup** (`packages/shared/src/tracks/spline.ts`): Added coarse-to-fine spatial indexing (`step = 4`, `±4` fine window) to `CompiledTrack.projectPoint(x, z, yHint)`, cutting full Vitest suite runtime from `18.41 s` down to `6.47 s` (`Test 4` 3-AI simulation dropped from `14.0 s` to `4.39 s`).
- **Direct WebGL2 Pipeline & Shadow Texel-Snapping** (`apps/client/src/App.tsx`, `apps/client/src/render/trackScene.ts`): Replaced 12-pass `EffectComposer`/`UnrealBloomPass` GPU bottleneck with direct `ACESFilmicToneMapping` WebGL2 rendering + additive glow halo sprites (`getGlowSpriteTexture()`), `1024x1024` `PCFShadowMap` with `0.5 m` texel-snapped sun target tracking, full GPU resource disposal on track switch, and `Math.min(accumulator + frameDt, FIXED_DT * 4)` anti-spiral-of-death clamping.
- **Zero Wasted React Re-Renders** (`apps/client/src/App.tsx`, `Minimap.tsx`, `HelmetVisor.tsx`, `TouchControls.tsx`): Memoized HUD components, guarded countdown state against 60 Hz redundant updates, throttled React HUD state sync to `10 Hz` (`100 ms`), paused offline physics cleanly while browsing `HUB`, and throttled in-world MyChron `CanvasTexture` uploads via rounded string diffing.

### Kart & Track Visual Upgrades
- **Kart Exterior & Interior Overhaul** (`apps/client/src/render/kartMesh.ts`): Added chromoly tubular chassis rails & steering column A-frame struts, translucent amber racing fuel tank between ankles, CNC footwell pedals + linkage, rear vented brake disc + red anodized caliper + gold axle sprocket, carbon cooling intake ducts on sidepods, dual-plane rear wing with gurney flap, exhaust pipe + carbon silencer, forged carbon sequential paddle shifters, contoured wrapped glove fingers gripping the wheel, tire tread texture + deep-dish billet rims + spindle nuts, live MyChron RPM bar, and dynamic rear rain/brake light halo sprite.
- **Atmospheric Cloud Shader & Gantry Halos** (`apps/client/src/render/trackScene.ts`): Upgraded outdoor sky shader with sunlit cirrus cloud ribbons and added glowing additive halo sprites on all 5 start gantry bulbs.

## [0.7.0] - Phases 4–7: Full 4-Track Roster, Biome Worlds, Garage Tuning, Championship & 4-Player Lobby
### Added
- **Tracks 2–4 & Overpass Physics** (`packages/shared/src/tracks/`, `packages/shared/src/tracks/spline.ts`):
  - **Neon Warehouse** (`neon-warehouse`): Technical Maze indoor arena (~575 m) featuring an elevated `y = 3.9 m` figure-8 bridge overpass, `yHint` overpass/underpass disambiguation in `CompiledTrack.projectPoint(x, z, yHint)`, ceiling neon light trusses, and steel support pillars (`apps/client/src/render/trackScene.ts`).
  - **Coastline Loop** (`harbor-night`): Coastal GP (~1040 m) with reflective bay ocean horizon, twilight sky shader, wet asphalt turn, and cobblestone wharf chicane.
  - **The Woodlands** (`ridgeline-run`): Forest Park Raceway (~920 m) with climbing crests (`+5.4 m`), downhill compressions (`-1.6 m`), banked S-bends, and dense pine/deciduous surrounds.
  - Weather surface physics (`KartWorld.setWeather('dry' | 'damp' | 'wet')` with deterministic wet puddles and gloss wet-asphalt reflection).
- **Race Hub, Garage Setup, Championship & Records UI** (`apps/client/src/ui/HubOverlay.tsx`, `apps/client/src/storage/localRecords.ts`, `packages/shared/src/race/championship.ts`):
  - Responsive 5-tab `HUB` modal (`Single Player`, `Garage & Setup` with all 4 karts + live livery switcher + 11 tuning sliders persisted per kart, `Multiplayer`, `Records`, `Settings` with USB steering wheel/gamepad deadzone & sensitivity calibration).
  - 4-Race Championship (`sunrise-circuit -> neon-warehouse -> harbor-night -> ridgeline-run`) with `10 / 6 / 4 / 2` points table (`rankRacers()`) and finish podium screen.
- **Full 4-Player Online Room Lobby** (`packages/shared/src/net/protocol.ts`, `apps/server/src/index.ts`, `apps/client/src/net/clientNet.ts`):
  - Create/Join 6-char rooms (`?room=XXXXXX` deep link + Copy Invite), host track/laps/weather/Bots-Fill settings, Ready status, server 3-2-1 countdown, authoritative multi-track Rapier simulation with AI-filled grid slots, results screen + Rematch, automatic host migration, and `30 s` `sessionToken` reconnect grace window.
- **Deployment**: Added multi-stage `apps/server/Dockerfile` and `docs/deploy.md` (Cloudflare Pages + Fly.io WebSocket instructions).

## [0.3.5] - Reference-Grade Track Overhaul, KartKraft Cockpit POV, Bloom & Live 3-AI Quick Race
### Added
- **Sunrise Circuit GP Layout & Environment** (`packages/shared/src/tracks/sunriseCircuit.ts`, `apps/client/src/render/trackScene.ts`): Rebuilt as a compact ~850 m GP complex with a visible Turn 1 sweep from the grid, Hairpin T2, Switchback S-curves (`T3–T4`), double-apex `T5`, and final hairpin `T6`, plus emerald-green painted runoff aprons, dark rubber racing groove, continuous sponsor barrier walls (`APEX KART GP`, `AERO-APEX RACING`, `VOLT`, `SUPERKART SERIES`), chain-link catch fencing, stacked torus tire walls, orange apex bollards, spectator crowd grandstands with floodlights, 2-story glass race control tower, paddock tents, `100/50/25` braking boards, rolling hills, 5-bulb glowing start/finish gantry (`setStartLights()`), and 4 painted grid boxes.
- **KartKraft-Grade First-Person Cockpit & Articulated Arms** (`apps/client/src/render/kartMesh.ts`, `apps/client/src/App.tsx`): Extruded aero nose cone & sculpted side pods, ground radial contact shadow decal, visible footwell pedals & brake master cylinder, rear rain brake light, flat-bottom two-tone steering wheel with hex bolts, raised MyChron-5S pod with 8 glowing 3D shift LEDs, dynamic shoulder-to-wrist articulated forearm sleeves preventing camera clipping at full lock, yellow-ringed racing slicks, calibrated `86°..98°` POV, and half-res `UnrealBloomPass` post-processing (`GFX: HIGH/MEDIUM` toggle in `CockpitHud.tsx`).
- **Live 3-AI Rivals & Quick Race** (`packages/shared/src/ai/driver.ts`, `apps/client/src/ui/CockpitHud.tsx`, `apps/client/src/App.tsx`): Added `AiKartDriver` with look-ahead racing line tracking, curvature speed control, traffic avoidance, and sequential shifting, spawning 3 AI karts on grid slots 0–2 ahead of the player (`POS 4/4`) with difficulty selector (`easy`/`medium`/`hard`/`pro`) and 5-light start countdown.
- `/packages/shared/tests/track_timing.test.ts`: Added 3-AI Sunrise Circuit test verifying clean multi-kart Turn 1 & switchback navigation (13/13 total tests passing).

## [0.3.0] - Phases 2 & 3: First-Person Cockpit, Graphics Upgrade, Audio v1, Mobile UI & Sunrise Circuit
### Added
- **Upgraded Graphics & Cockpit**: Sculpted beveled kart bodywork, carbon-fiber weave, clearcoat PBR paint, procedural sky PMREM environment reflections (`envMap.ts`), articulated forearms/gloves, MyChron-style digital steering-wheel LCD dash (`kartMesh.ts`), helmet visor vignette & G-force/kerb head physics + motion comfort mode (`HelmetVisor.tsx`), look-back (`C`) & free-look (`Z`/`X`/right-stick), and pooled instanced tire-smoke/gravel/grass particle system (`particles.ts`).
- **Procedural Web Audio v1** (`kartAudio.ts`): RPM & throttle-driven engine synth (4-stroke, 2-stroke, sequential whine, EV motor), slip-scaled tire squeal, kerb/gravel rumble, and speed wind rush with mute toggle.
- **Mobile-Friendly HUD & Icons** (`CockpitHud.tsx`, `Icons.tsx`, `Minimap.tsx`, `TouchControls.tsx`): Responsive icon-driven bar, live SVG track minimap, 3-sector lap timer with live delta, collapsible F3 telemetry, and multi-touch mobile controls verified at `844x390` landscape.
- **Track 1 — Sunrise Circuit**: Closed Catmull-Rom spline compiler (`spline.ts`), shared Rapier trimesh + barrier walls, `sunriseCircuit.ts` (~900 m GP loop), grandstands, start/finish gantry, 3D FIA kerbs, tire walls, pine trees, toggleable Racing Line Coach (`trackScene.ts`), 3-sector `RaceLapTimer` (`timing.ts`), and 20 Hz sampled-state `GhostRecorder`/`GhostPlayer` (`ghost.ts`) tagged with `physicsVersion`.
- `/packages/shared/tests/track_timing.test.ts`: Automated tests for Sunrise Circuit trimesh, 3-sector lap timing, and 20 Hz ghost interpolation.

## [0.1.5] - Phase 1.5: Networked Flat-Plane Slice & Mobile Controls
### Added
- `/packages/shared/src/net/`: Quantized binary-safe protocol (`protocol.ts`), `PredictionEngine` with 128-frame ring buffer, `setKartState()` rewind + replay, `14 Hz` exponential visual smoothing (`2.5 m/s` velocity cap, `0.75 m` hard snap), `RemoteKartInterpolator` (100 ms buffer + 150 ms capped extrapolation), and `NetemQueue`.
- `/apps/server`: Authoritative 60 Hz (`2 × 120 Hz` substeps) Node.js `ws` server with 25 Hz quantized snapshot broadcast, 3-input redundancy, per-player `inputQueue` alignment, and simulated netem (`150 ms RTT + 2% loss`).
- `/apps/client`: Live `GameNetClient`, remote kart interpolation rendering, responsive icon-driven HUD (`Icons.tsx`), and multi-touch mobile controls (`TouchControls.tsx`).
- `/packages/shared/tests/network_prediction.test.ts`: Automated 2-client prediction/collision/netem integration tests passing (`< 0.15 m` steady-state error).

## [0.1.0] - Phase 1: Physics Prototype & Proving Ground
### Added
- Monorepo setup (`npm workspaces`, strict TypeScript, ESLint, Vitest).
- `/packages/shared` deterministic 120 Hz vehicle dynamics (`Pacejka` Magic Formula with load sensitivity & friction-ellipse combined slip, solid rear axle + chassis-flex caster jacking inside-rear wheel lift, Ackermann + speed-sensitive steering, centrifugal/sequential/electric drivetrains, rear-only & 4-wheel hydraulic brakes, aero drag & slipstream).
- All 4 kart classes (`rookie-rental`, `junior-sprint`, `pro-shifter-kz`, `volt-ekart`) calibrated and verified against numerical Section 4.9 targets.
- Automated physics verification suite (`/packages/shared/tests/physics.test.ts`) passing all 7 tests (free fall, coasting, 4-kart accel & top speed, dry/wet/grass braking, skidpad 1.1–1.6 g + inside rear lift, 1200-tick Rapier determinism, and 300 ms rewind fidelity).
- `/apps/client` Three.js WebGL2 Proving Ground with stylized-realistic PBR karts, surface strips (dry, wet, kerb, grass, gravel, skidpad), smooth keyboard ramping, and responsive live F3 telemetry overlay.
- Implicit tire-stiffness wheel-spin damping (`I_eff = I + dt * kSlip`) eliminating low-speed front-wheel Euler oscillation.
- Documentation: `docs/tuning_notes.md`, `docs/KNOWN_ISSUES.md`, `ASSETS_LICENSE.md`.
