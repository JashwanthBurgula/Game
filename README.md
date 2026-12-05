# APEX KART — First-Person Sim-Lite Go-Karting

Browser-based first-person sim-lite go-kart racing built with TypeScript, Vite, React, Three.js (WebGL2), Rapier WASM + custom 120 Hz Pacejka vehicle dynamics, and Node.js WebSockets.

## Monorepo Layout
- `/apps/client`: Vite + React UI + Three.js WebGL2 renderer & local 120 Hz prediction
- `/apps/server`: Authoritative 60 Hz Node.js `ws` server & SQLite persistence (Phase 1.5 / 6 / 8A)
- `/packages/shared`: Single-source-of-truth 120 Hz physics, Rapier wrapper, kart configs, net protocol
- `/packages/tools`: Track spline compiler, netem & load-test harnesses (Phase 1.5 / 3 / 9)
- `/docs`: Tuning notes, known issues, and architecture docs

## Quick Start (Phase 1)
```bash
npm install
npm test            # Run Section 4.9 physics verification suite
npm run lint        # ESLint across packages and apps
npm run build       # TypeScript + Vite production build
npm run dev:client  # Launch Phase 1 Proving Ground at http://localhost:5173
```

## Controls (Phase 1)
- `W` / `Up`: Throttle (smooth analog ramp)
- `S` / `Down`: Brake
- `A` / `D` or `Left` / `Right`: Steer (speed-sensitive rate)
- `Shift` / `E`: Shift Up (Pro Shifter KZ)
- `Ctrl` / `Q`: Shift Down
- `V`: Cycle Phase 1 Camera (`Driver` / `Chase` / `Orbit`)
- `F3`: Toggle Vehicle Telemetry Overlay
- `R`: Reset Kart
