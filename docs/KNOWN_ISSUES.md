# Known Issues

## Current Milestone (Post-Phase 3 Visual/Track/AI Upgrade)
- **Tracks 2–4 pending (Phase 7)**: Currently **Sunrise Circuit (GP)** (with live Quick Race vs 3 AI, Time Trial + Ghost, and Online Rooms) and **Proving Ground** are playable; **Technical Maze**, **Coastline Loop**, and **Woodlands** arrive in Phase 7.
- **Garage Tuning & Menus pending (Phase 4)**: All 4 kart classes are drivable with distinct physics, cockpit styles, and engine audio from the quick setup drawer; dedicated Main Menu, Garage setup sliders, and Championship UI arrive in Phase 4.
- **Full Multiplayer Lobby UI pending (Phase 6)**: Quick-join online rooms work via Room ID, while the full 4-player Lobby UI, Ready status, host migration, and 30s reconnect token arrive in Phase 6.
- **Software WebGL frame rate**: On headless/software WebGL renderers without hardware GPU acceleration, half-res `UnrealBloomPass` + shadow maps run around ~20 FPS; toggling `GFX: MEDIUM` in the setup drawer disables bloom post-processing for faster software rendering, while hardware GPUs target 60 FPS.
- **Background tab `rAF` throttling**: When testing two browser tabs on one machine, backgrounding a connected tab pauses its `requestAnimationFrame` prediction loop until brought to foreground.
