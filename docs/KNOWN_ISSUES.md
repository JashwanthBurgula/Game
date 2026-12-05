# Known Issues

## Phases 2 & 3 — Cockpit, Audio, Mobile UI & Sunrise Circuit
- **Tracks 2–4 pending (Phase 7)**: Currently **Sunrise Circuit (GP)** and **Proving Ground** are playable; **Neon Warehouse**, **Ridgeline Run**, and **Harbor Night GP** arrive in Phase 7.
- **Garage Tuning UI & AI Bots pending (Phases 4–5)**: All 4 kart classes are drivable with distinct physics, cockpit styles, and engine audio; interactive Garage tuning sliders and AI opponents arrive next in Phases 4–5.
- **Full Multiplayer Lobby & Countdown pending (Phase 6)**: Quick-join online rooms work on both `Sunrise Circuit` and `Proving Ground` (`FLAT*`), while the full 4-player Lobby UI, Ready status, 3-2-1 countdown, host migration, and 30s reconnect token arrive in Phase 6.
- **Background tab `rAF` throttling**: When testing two browser tabs on one machine, backgrounding a connected tab pauses its `requestAnimationFrame` prediction loop until brought to foreground.
