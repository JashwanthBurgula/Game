import type { CalibrationProfile, CvSettings } from '../input/controls.js';
import type { ExportedMlpWeights } from './classifier.js';
import { CvPipelineProcessor } from './cvProcessor.js';

type WorkerInMsg =
  | { type: 'init'; origin: string; enableFace: boolean }
  | { type: 'frame'; bitmap: ImageBitmap; captureTimestampMs: number }
  | { type: 'settings'; settings: Partial<CvSettings> }
  | { type: 'calibrate' }
  | { type: 'set_calibration'; profile: Partial<CalibrationProfile> }
  | { type: 'load_weights'; weights: ExportedMlpWeights }
  | { type: 'dispose' };

const processor = new CvPipelineProcessor();
let initialized = false;

self.onmessage = async (event: MessageEvent<WorkerInMsg>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    try {
      const info = await processor.init(msg.origin, msg.enableFace);
      initialized = true;
      self.postMessage({ type: 'ready', ...info });
    } catch (err) {
      self.postMessage({
        type: 'init_error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'settings') {
    processor.updateSettings(msg.settings);
    return;
  }

  if (msg.type === 'calibrate') {
    processor.startCalibration(performance.now());
    return;
  }

  if (msg.type === 'set_calibration') {
    processor.setCalibration(msg.profile);
    return;
  }

  if (msg.type === 'load_weights') {
    processor.loadMlpWeights(msg.weights);
    return;
  }

  if (msg.type === 'dispose') {
    processor.dispose();
    initialized = false;
    return;
  }

  if (msg.type === 'frame') {
    const bitmap = msg.bitmap;
    try {
      if (initialized) {
        const result = processor.processFrame(bitmap, msg.captureTimestampMs);
        self.postMessage(result);
      } else {
        self.postMessage({ type: 'dropped' });
      }
    } catch (err) {
      self.postMessage({
        type: 'frame_error',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      bitmap.close();
    }
  }
};
