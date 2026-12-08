# APEX KART — Sim-Lite First-Person Go-Karting + On-Device CV Control

Browser-based first-person sim-lite go-kart racing built with TypeScript, Vite, React, Three.js (WebGL2), Rapier WASM + custom 120 Hz Pacejka vehicle dynamics, Node.js WebSockets, and **on-device MediaPipe + TensorFlow.js hand/face computer vision control**.

- **Live Deployment:** https://apex-kart-gp-lyart.vercel.app
- **CV Technical Design:** [docs/cv-architecture.md](docs/cv-architecture.md)
- **Colab MLP Notebook:** [ml/train_gestures.ipynb](ml/train_gestures.ipynb)

## Monorepo Layout
- `/apps/client`: Vite + React UI + Three.js WebGL2 renderer + Web Worker MediaPipe/TF.js CV pipeline
- `/apps/server`: Authoritative 60 Hz Node.js `ws` multiplayer server (`Vercel Fluid Compute` + `Dockerfile`)
- `/packages/shared`: Single-source-of-truth 120 Hz Rapier + Pacejka physics, kart configs, tracks, net protocol
- `/ml`: Google Colab gesture training & ablation notebook (`ml/train_gestures.ipynb`)
- `/docs`: CV architecture & tuning docs

## Computer Vision Controls (Zero Backend / 100% On-Device)
Click **`CV`** in the top bar (or **`HUB -> Settings -> Enable Webcam Steering`**) to drive hands-free over HTTPS:
- **Virtual Wheel Steering**: Hold two hands like a wheel (`atan2` wrist angle, `±42°` range, `5°` dead zone, `1.45` expo curve, **One Euro filter**).
- **Throttle / Brake**: **Open Palms** accelerate (or toggle **Auto-Throttle** to prevent arm fatigue); **Closed Fists** brake.
- **Nitro Boost**: Quick forward push of both hands toward the camera triggers rechargeable **N2O** torque boost + exhaust flame.
- **Horn**: **Thumb-Index Pinch** triggers the dual-tone kart horn (reset remains on `[R]` / HUD bar so driving grips never reset your race).
- **Face Head-Look & Drowsiness**: MediaPipe Face Landmarker tracks head yaw/roll for cockpit camera look and **Eye Aspect Ratio (EAR)** for fatigue alerts.
- **Safety Fallbacks**: Keyboard (`WASD` / `Space` / `H`), Touch, and USB Gamepads override CV instantaneously, and hand-tracking loss holds briefly then decays smoothly to center without snapping.

> **Privacy:** All webcam `ImageBitmap` frames are processed strictly on-device inside browser memory and discarded immediately after inference. No video or images are ever uploaded.

## Quick Start
```bash
npm install
npm test            # Run shared physics, netcode, track & CV pipeline Vitest suites
npm run lint        # ESLint across packages and apps
npm run build       # TypeScript + Vite production build
npm run dev:client  # Launch local client at http://localhost:5173
```

## Keyboard / Gamepad Controls
- `W` / `Up`: Throttle · `S` / `Down`: Brake
- `A` / `D` or `Left` / `Right`: Steer
- `Space`: Nitro Boost · `H`: Horn
- `Shift` / `E`: Shift Up · `Ctrl` / `Q`: Shift Down (Pro Shifter KZ)
- `V`: Cycle Camera (`Driver` / `Chase` / `Orbit`) · `Z` / `X` / `C`: Look Left / Right / Back
- `F3`: Toggle Physics Telemetry · `R`: Reset Kart
