# Known Issues

## Current Milestone (Phases 4–7 Complete)
- **Server Persistence & WebRTC Voice Chat (Phase 8)**: Personal best lap records and 20 Hz ghosts persist locally per device in `localStorage` (`physicsVersion` tagged); shared global SQLite leaderboards on a Fly Persistent Volume and optional WebRTC P2P voice chat remain scoped for Phase 8.
- **Hardware Force Feedback (Phase 8B)**: Steering wheel/gamepad analog steering, throttle, brake, paddles, deadzone, and sensitivity calibration work via the Gamepad API; hardware torque Force Feedback (`vibrationActuator` / WebHID) is scoped for Phase 8B.
- **Software WebGL frame rate**: On headless/software WebGL renderers without hardware GPU acceleration, half-res `UnrealBloomPass` + shadow maps run around ~20 FPS; toggling `GFX: MEDIUM` in Settings/Setup disables bloom post-processing for faster software rendering, while hardware GPUs target 60 FPS.
- **Background tab `rAF` throttling**: When testing two browser tabs on one machine, backgrounding a connected tab pauses its `requestAnimationFrame` prediction loop until brought to foreground.
