import {
  DEFAULT_CV_SETTINGS,
  controls,
  resetCvTelemetry,
  type CalibrationProfile,
  type CvSettings,
} from './controls.js';
import type { ExportedMlpWeights } from '../vision/classifier.js';
import { CvPipelineProcessor, type CvOutputPacket } from '../vision/cvProcessor.js';
import { CvMetricsTracker } from '../tools/metrics.js';
import { GestureDatasetRecorder } from '../tools/recorder.js';

const CALIB_STORAGE_KEY = 'apex_cv_calibration_v1';
const SETTINGS_STORAGE_KEY = 'apex_cv_settings_v1';

export function loadSavedCvSettings(): CvSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CV_SETTINGS };
    return { ...DEFAULT_CV_SETTINGS, ...(JSON.parse(raw) as Partial<CvSettings>) };
  } catch {
    return { ...DEFAULT_CV_SETTINGS };
  }
}

export function saveCvSettings(settings: CvSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedCvCalibration(): CalibrationProfile | null {
  try {
    const raw = localStorage.getItem(CALIB_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CalibrationProfile;
  } catch {
    return null;
  }
}

function saveCvCalibration(profile: CalibrationProfile): void {
  try {
    localStorage.setItem(CALIB_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

type WorkerOutMsg =
  | CvOutputPacket
  | { type: 'ready'; delegate: string; faceEnabled: boolean }
  | { type: 'init_error'; error: string }
  | { type: 'frame_error'; error: string }
  | { type: 'dropped' };

/**
 * Main-thread bridge managing webcam capture (640x480 @ 30Hz via requestVideoFrameCallback),
 * strict 1-frame-in-flight zero-copy ImageBitmap transfers to the CV worker (with automatic
 * off-render main-thread fallback if worker WASM fails), and latest-value updates to `controls`.
 */
export class GestureVisionBridge {
  private worker: Worker | null = null;
  private fallbackProc: CvPipelineProcessor | null = null;
  private usingWorker = true;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private rvfcHandle: number | null = null;
  private rafFallbackHandle: number | null = null;

  private running = false;
  private inFlight = false;
  private lastFallbackFrameMs = 0;
  private cvFrameCount = 0;
  private cvFpsWindowStart = performance.now();
  private delegateInfo = 'initializing';

  public settings: CvSettings = loadSavedCvSettings();
  public readonly recorder = new GestureDatasetRecorder();
  public readonly metrics = new CvMetricsTracker();
  public onHorn?: () => void;
  public onReset?: () => void;
  public onStatusChange?: () => void;

  public getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  public getDelegateInfo(): string {
    return this.delegateInfo;
  }

  public async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    controls.cvInitializing = true;
    controls.cvError = null;
    this.onStatusChange?.();

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Webcam API unavailable (HTTPS required).');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 30 },
          facingMode: 'user',
        },
        audio: false,
      });

      if (!this.running) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      this.video = video;

      await this.initProcessor();

      controls.cvActive = true;
      controls.cvInitializing = false;
      this.inFlight = false;
      this.cvFrameCount = 0;
      this.cvFpsWindowStart = performance.now();
      this.onStatusChange?.();

      this.scheduleNextFrame();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.stop();
      controls.cvError = msg;
      controls.cvInitializing = false;
      this.onStatusChange?.();
    }
  }

  private async initProcessor(): Promise<void> {
    const savedCalib = loadSavedCvCalibration();
    const origin = window.location.origin;

    try {
      const workerReady = await new Promise<{ delegate: string; faceEnabled: boolean }>((resolve, reject) => {
        const w = new Worker(new URL('../vision/worker.ts', import.meta.url), { type: 'module' });
        const timeoutId = window.setTimeout(() => {
          w.terminate();
          reject(new Error('CV worker init timed out'));
        }, 12000);

        w.onmessage = (ev: MessageEvent<WorkerOutMsg>) => {
          const d = ev.data;
          if (d.type === 'ready') {
            window.clearTimeout(timeoutId);
            this.worker = w;
            this.usingWorker = true;
            w.onmessage = (msgEv) => this.handleWorkerMessage(msgEv.data);
            resolve({ delegate: d.delegate, faceEnabled: d.faceEnabled });
          } else if (d.type === 'init_error') {
            window.clearTimeout(timeoutId);
            w.terminate();
            reject(new Error(d.error));
          }
        };
        w.onerror = (err) => {
          window.clearTimeout(timeoutId);
          w.terminate();
          reject(new Error(err.message || 'CV Worker failed to start'));
        };
        w.postMessage({ type: 'init', origin, enableFace: this.settings.headLookEnabled });
      });

      this.delegateInfo = `Worker (${workerReady.delegate})`;
      this.worker?.postMessage({ type: 'settings', settings: this.settings });
      if (savedCalib) {
        this.worker?.postMessage({ type: 'set_calibration', profile: savedCalib });
      }
    } catch {
      // Fallback: run off-render at ~22 Hz on main thread if Vite/browser restricts module-worker WASM
      const proc = new CvPipelineProcessor();
      const info = await proc.init(origin, this.settings.headLookEnabled);
      proc.updateSettings(this.settings);
      if (savedCalib) proc.setCalibration(savedCalib);
      this.fallbackProc = proc;
      this.usingWorker = false;
      this.delegateInfo = `MainThread (${info.delegate})`;
    }
  }

  private scheduleNextFrame(): void {
    if (!this.running || !this.video) return;
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };

    if (typeof v.requestVideoFrameCallback === 'function') {
      this.rvfcHandle = v.requestVideoFrameCallback(() => {
        const now = performance.now();
        if (now - this.lastFallbackFrameMs >= 42) {
          this.lastFallbackFrameMs = now;
          void this.onCameraFrame();
        }
        this.scheduleNextFrame();
      });
    } else {
      this.rafFallbackHandle = requestAnimationFrame(() => {
        const now = performance.now();
        if (now - this.lastFallbackFrameMs >= 42) {
          this.lastFallbackFrameMs = now;
          void this.onCameraFrame();
        }
        this.scheduleNextFrame();
      });
    }
  }

  private async onCameraFrame(): Promise<void> {
    if (!this.running || !this.video) return;
    if (this.video.readyState < 2 || this.video.videoWidth === 0) return;

    // Strict backpressure: 1 frame in flight max — drop camera frames while worker is busy
    if (this.inFlight) return;
    this.inFlight = true;
    const captureTimestampMs = performance.now();

    try {
      if (this.usingWorker && this.worker) {
        const bitmap = await createImageBitmap(this.video);
        this.worker.postMessage({ type: 'frame', bitmap, captureTimestampMs }, [bitmap]);
      } else if (this.fallbackProc) {
        const packet = this.fallbackProc.processFrame(this.video, captureTimestampMs);
        this.applyOutputPacket(packet);
        this.inFlight = false;
      } else {
        this.inFlight = false;
      }
    } catch {
      this.inFlight = false;
    }
  }

  private handleWorkerMessage(msg: WorkerOutMsg): void {
    if (msg.type === 'cv_result') {
      this.inFlight = false;
      this.applyOutputPacket(msg);
    } else if (msg.type === 'dropped' || msg.type === 'frame_error') {
      this.inFlight = false;
    }
  }

  private applyOutputPacket(pkt: CvOutputPacket): void {
    const now = performance.now();
    this.cvFrameCount += 1;
    const winMs = now - this.cvFpsWindowStart;
    if (winMs >= 500) {
      controls.cvFps = (this.cvFrameCount * 1000) / winMs;
      this.cvFrameCount = 0;
      this.cvFpsWindowStart = now;
    }

    // Latest-value semantics: copy scalars in-place cleanly
    controls.steer = pkt.steer;
    controls.throttle = pkt.throttle;
    controls.brake = pkt.brake;
    controls.nitro = pkt.nitro;
    controls.lookYawRad = pkt.lookYawRad;
    controls.headLeanRad = pkt.headLeanRad;
    controls.handsDetected = pkt.handsDetected;
    controls.gestureState = pkt.gestureState;
    controls.ruleGesture = pkt.ruleGesture;
    controls.mlpGesture = pkt.mlpGesture;
    controls.mlpConfidence = pkt.mlpConfidence;
    controls.nitroTriggered = pkt.nitro;
    controls.rawSteerAngleDeg = pkt.rawAngleDeg;
    controls.rawNormalizedSteer = pkt.rawNormalizedSteer;
    controls.filteredSteer = pkt.steer;
    controls.inferMs = pkt.inferMs;
    controls.totalLatencyMs = now - pkt.captureTimestampMs;
    controls.earAvg = pkt.earAvg;
    controls.drowsyAlert = pkt.drowsyAlert;
    controls.blinkCount = pkt.blinkCount;
    controls.calibrating = pkt.calibrating;
    controls.calibrationProgress = pkt.calibrationProgress;
    controls.handLandmarks = pkt.handLandmarks;
    controls.faceDetected = pkt.faceDetected;
    controls.lastCvUpdateMs = now;

    if (pkt.calibrationProfile?.calibrated) {
      saveCvCalibration(pkt.calibrationProfile);
    }

    this.recorder.recordFrame(pkt.handLandmarks);

    if (pkt.hornEdge) {
      controls.horn = true;
      this.onHorn?.();
    }
    if (pkt.resetEdge) {
      controls.reset = true;
      this.onReset?.();
    }
  }

  public updateSettings(next: Partial<CvSettings>): void {
    this.settings = { ...this.settings, ...next };
    saveCvSettings(this.settings);
    this.worker?.postMessage({ type: 'settings', settings: next });
    this.fallbackProc?.updateSettings(next);
  }

  public triggerCalibration(): void {
    this.worker?.postMessage({ type: 'calibrate' });
    this.fallbackProc?.startCalibration(performance.now());
  }

  public loadCustomMlpWeights(weights: ExportedMlpWeights): void {
    this.worker?.postMessage({ type: 'load_weights', weights });
    this.fallbackProc?.loadMlpWeights(weights);
  }

  public stop(): void {
    this.running = false;
    this.inFlight = false;

    const v = this.video as (HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }) | null;
    if (v && this.rvfcHandle !== null && typeof v.cancelVideoFrameCallback === 'function') {
      v.cancelVideoFrameCallback(this.rvfcHandle);
    }
    if (this.rafFallbackHandle !== null) {
      cancelAnimationFrame(this.rafFallbackHandle);
    }
    this.rvfcHandle = null;
    this.rafFallbackHandle = null;

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video = null;

    if (this.worker) {
      this.worker.postMessage({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallbackProc) {
      this.fallbackProc.dispose();
      this.fallbackProc = null;
    }

    resetCvTelemetry();
    this.onStatusChange?.();
  }
}
