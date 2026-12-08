# Apex Kart — Hand-Gesture Computer Vision System Design

## 1. Dual-Loop Real-Time Architecture (60 FPS Target)

To guarantee zero frame hitching on the 16.67 ms WebGL2 render budget, computer vision inference never runs synchronously in the `requestAnimationFrame` render/physics tick:

```text
Webcam (640x480 @ 30 Hz via requestVideoFrameCallback)
   |
   |  Transferable ImageBitmap (zero-copy, strict 1-frame-in-flight backpressure)
   v
[ Web Worker: apps/client/src/vision/worker.ts ]
   ├── MediaPipe HandLandmarker (lite, numHands=2, GPU delegate + CPU fallback)
   ├── MediaPipe FaceLandmarker (yaw look, roll lean, Eye Aspect Ratio blink/drowsy)
   ├── VirtualWheelProcessor (atan2 wrist angle, 2s calibration, 5° deadzone, expo curve)
   ├── OneEuroFilter (balanced / smooth / unfiltered ablation)
   └── Classifier (Rule-Based baseline vs 63-D Wrist-Normalized MLP + Hysteresis State Machine)
   |
   |  Compact numeric packet (~20 scalars + landmarks)
   v
[ Unified Latest-Value Controls: apps/client/src/input/controls.ts ]
   |   ^                       ^
   |   | Immediate override    |
   |  Keyboard (WASD / Space)  Gamepad / Wheel / Touch
   v
[ Main Thread Game Loop: App.tsx ]
   ├── 120 Hz Rapier + Pacejka physics (offline) / 60 Hz prediction (online)
   ├── Three.js WebGL2 First-Person Cockpit + Nitro particles + Horn Audio
   └── 30 Hz CV Debug Overlay + Latency Profiler + JSONL Dataset Recorder
```

## 2. Gesture Mapping & Controls

| Signal | Gesture / Feature | Action |
| :--- | :--- | :--- |
| **Virtual Wheel Steering** | `atan2(rightWrist.y - leftWrist.y, rightWrist.x - leftWrist.x)` mapped across `±42°`, `5°` dead zone, `1.45` expo curve | Analog Kart Steering (`-1` to `+1`) |
| **Throttle** | Open Palms (or Auto-Throttle `ON` to reduce gorilla-arm fatigue) | Analog Gas (`0` to `1`) |
| **Brake / Reverse** | Closed Fists (`stableGesture === 'closed_fist'`) | Full Hydraulic Brake (`1.0`) |
| **Nitro Boost** | Quick forward push of both hands toward camera (palm-scale surge `>1.24x` baseline) | Rechargeable N2O Drive Torque Boost + Blue Exhaust Plume + FOV Punch |
| **Horn / Reset** | Thumb-Index Pinch (`40 ms` tap = Horn, `1.35 s` hold = Track Reset offline) | Dual-tone Kart Horn / Reset |
| **Multimodal Head Pose** | Face Landmarker yaw + roll (`6°` center dead zone) + Eye Aspect Ratio (`EAR < 0.205`) | Cockpit Look Yaw, Body Lean & Drowsiness Alert |

## 3. Research & Ablation Methodology

1. **Latency Measurement (`CvMetricsTracker`)**: Logs capture-to-infer (`inferMs`) and capture-to-game-apply (`totalLatencyMs`, target `< 100 ms`), rolling p95 latency, game FPS, and CV Hz.
2. **Filter Ablation (`OneEuro` vs `Raw`)**: Toggle live in the CV debug overlay (`Filter: OneEuro / RAW`) and export `apex-kart-cv-study-*.csv` to quantify RMS steering jitter reduction and off-track counts.
3. **Custom ML Training (`ml/train_gestures.ipynb`)**: Record labeled `63-D` wrist-normalized landmark samples (`open_palm`, `closed_fist`, `pinch`, `neutral_wheel`) tagged with `lighting`, `handSize`, and `cameraHeight`. Train the MLP on Colab, inspect confusion matrices and per-class F1 across lighting conditions, and hot-load `apex_mlp_weights.json` into the live game.
4. **Privacy**: All camera frames stay in local browser RAM inside `ImageBitmap` objects (closed immediately after inference) and nothing is transmitted over the network.
