# Known Issues

## Current Milestone (Phases 4–7 + Optimization Pass)
- **Server Persistence & WebRTC Voice Chat (Phase 8)**: Personal best lap records and 20 Hz ghosts persist locally per device in `localStorage` (`physicsVersion` tagged); shared global SQLite leaderboards on a Fly Persistent Volume and optional WebRTC P2P voice chat remain scoped for Phase 8.
- **Hardware Force Feedback (Phase 8B)**: Steering wheel/gamepad analog steering, throttle, brake, paddles, deadzone, and sensitivity calibration work via the Gamepad API; hardware torque Force Feedback (`vibrationActuator` / WebHID) is scoped for Phase 8B.
- **Software WebGL vs Hardware GPU Frame Rate**: On headless software WebGL (SwiftShader CPU rendering) with real-time `PCFShadowMap` shadows, frame rate caps at ~30 FPS (hardware GPUs run 60+ FPS cleanly); switching `Graphics` to `MEDIUM` disables dynamic shadow map passes for maximum speed on low-power integrated graphics.
- **Background tab `rAF` throttling**: When testing two browser tabs on one machine, backgrounding a connected tab pauses its `requestAnimationFrame` prediction loop until brought to foreground.
