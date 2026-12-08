import { clamp, moveTowards, type KartInput } from '@apex/shared';
import type { TouchInputState } from '../ui/TouchControls.js';
import { controls } from './controls.js';

export interface InputActions {
  toggleTelemetry: boolean;
  resetKart: boolean;
  cycleCamera: boolean;
  horn: boolean;
}

export class InputController {
  private readonly keys = new Set<string>();
  private throttle = 0;
  private brake = 0;
  private steer = 0;
  private gestureSteer = 0;
  private steerSensitivity = 1.0;
  private steerDeadzone = 0.04;
  private pendingActions: InputActions = {
    toggleTelemetry: false,
    resetKart: false,
    cycleCamera: false,
    horn: false,
  };

  public setCalibration(sensitivity: number, deadzone: number): void {
    this.steerSensitivity = clamp(sensitivity, 0.5, 1.6);
    this.steerDeadzone = clamp(deadzone, 0.0, 0.25);
  }

  public getConnectedGamepadName(): string | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (pad && pad.connected) return pad.id;
    }
    return null;
  }

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) {
      this.keys.add(e.code);
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'F3') {
      e.preventDefault();
      this.pendingActions.toggleTelemetry = true;
    } else if (e.code === 'KeyR') {
      this.pendingActions.resetKart = true;
    } else if (e.code === 'KeyV') {
      this.pendingActions.cycleCamera = true;
    } else if (e.code === 'KeyH') {
      this.pendingActions.horn = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = () => {
    this.keys.clear();
  };

  public attach(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  public detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  public consumeActions(): InputActions {
    const out: InputActions = {
      toggleTelemetry: this.pendingActions.toggleTelemetry,
      resetKart: this.pendingActions.resetKart,
      cycleCamera: this.pendingActions.cycleCamera,
      horn: this.pendingActions.horn || controls.horn,
    };
    this.pendingActions.toggleTelemetry = false;
    this.pendingActions.resetKart = false;
    this.pendingActions.cycleCamera = false;
    this.pendingActions.horn = false;
    controls.reset = false;
    controls.horn = false;
    return out;
  }

  public isLookingBack(): boolean {
    if (this.keys.has('KeyC')) return true;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (pad?.buttons[3]?.pressed) return true;
    }
    return false;
  }

  public getLookYawRad(): number {
    let look = controls.cvActive && controls.faceDetected ? controls.lookYawRad : 0;
    if (this.keys.has('KeyZ')) look += 0.85;
    if (this.keys.has('KeyX')) look -= 0.85;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      const rx = pad?.axes[2] ?? 0;
      if (Math.abs(rx) > 0.12) look -= rx * 1.1;
      break;
    }
    return clamp(look, -1.15, 1.15);
  }

  public sample(dt: number, speedMps: number, touch?: TouchInputState): KartInput {
    const keyThrottle =
      this.keys.has('KeyW') || this.keys.has('ArrowUp') || (touch?.throttle ?? 0) > 0.5 ? 1 : 0;
    const keyBrake =
      this.keys.has('KeyS') || this.keys.has('ArrowDown') || (touch?.brake ?? 0) > 0.5 ? 1 : 0;
    const left =
      this.keys.has('KeyA') || this.keys.has('ArrowLeft') || (touch?.steer ?? 0) < -0.2 ? 1 : 0;
    const right =
      this.keys.has('KeyD') || this.keys.has('ArrowRight') || (touch?.steer ?? 0) > 0.2 ? 1 : 0;
    const rawSteer = right - left;
    const keyNitro = this.keys.has('Space');

    const keyOrTouchActive =
      this.keys.has('KeyW') ||
      this.keys.has('ArrowUp') ||
      this.keys.has('KeyS') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('KeyA') ||
      this.keys.has('ArrowLeft') ||
      this.keys.has('KeyD') ||
      this.keys.has('ArrowRight') ||
      keyNitro ||
      Boolean(
        touch &&
          (touch.throttle > 0.2 || touch.brake > 0.2 || Math.abs(touch.steer) > 0.1)
      );

    // Smooth analog ramping for keyboard/touch so throttle/brake/steer feel natural
    this.throttle = moveTowards(this.throttle, keyThrottle, (keyThrottle > this.throttle ? 6.5 : 10) * dt);
    this.brake = moveTowards(this.brake, keyBrake, (keyBrake > this.brake ? 7.5 : 12) * dt);

    const speedTaper = clamp(1.0 - speedMps / 38, 0.42, 1.0);
    const steerInRate = 4.6 * speedTaper;
    const steerOutRate = 14.0;
    const rate = Math.abs(rawSteer) > Math.abs(this.steer) ? steerInRate : steerOutRate;
    const clampedTarget = rawSteer * clamp(1.0 - speedMps / 82, 0.70, 1.0);
    this.steer = moveTowards(this.steer, clampedTarget, rate * dt);

    let outThrottle = this.throttle;
    let outBrake = this.brake;
    let outSteer = this.steer * (rawSteer !== 0 ? clamp(this.steerSensitivity, 0.75, 1.25) : 1);
    let nitro = keyNitro;
    let shiftUp =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('KeyE') ||
      Boolean(touch?.shiftUp);
    let shiftDown =
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyQ') ||
      Boolean(touch?.shiftDown);

    // Merge connected Gamepad / Steering wheel if active
    let padActive = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      const rawAx = pad.axes[0] ?? 0;
      const mag = Math.abs(rawAx);
      const ax0 =
        mag > this.steerDeadzone
          ? Math.sign(rawAx) * clamp(((mag - this.steerDeadzone) / (1 - this.steerDeadzone)) * this.steerSensitivity, 0, 1)
          : 0;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (Math.abs(ax0) > 0.02 || rt > 0.05 || lt > 0.05 || pad.buttons[0]?.pressed) {
        padActive = true;
      }
      if (Math.abs(ax0) > Math.abs(outSteer)) outSteer = clamp(ax0, -1, 1);
      if (rt > outThrottle) outThrottle = rt;
      if (lt > outBrake) outBrake = lt;
      if (pad.buttons[0]?.pressed) nitro = true;
      if (pad.buttons[5]?.pressed) shiftUp = true;
      if (pad.buttons[4]?.pressed) shiftDown = true;
      break;
    }

    // Gesture fallback blend: always yields immediately to active keyboard/touch/gamepad input
    if (controls.cvActive && !keyOrTouchActive && !padActive) {
      const smoothAlpha = 1 - Math.exp(-18 * dt);
      this.gestureSteer += (controls.steer - this.gestureSteer) * smoothAlpha;
      outSteer = clamp(this.gestureSteer * clamp(this.steerSensitivity, 0.75, 1.35), -1, 1);
      outBrake = Math.max(outBrake, controls.brake);
      outThrottle = Math.max(outThrottle, controls.throttle);
      nitro = nitro || controls.nitro;
      controls.source = 'gesture';
    } else if (padActive) {
      this.gestureSteer = outSteer;
      controls.source = 'gamepad';
    } else if (touch && (touch.throttle > 0.2 || touch.brake > 0.2 || Math.abs(touch.steer) > 0.1)) {
      this.gestureSteer = outSteer;
      controls.source = 'touch';
    } else {
      this.gestureSteer = outSteer;
      controls.source = 'keyboard';
    }

    if (controls.autoAccel && outBrake < 0.15) {
      outThrottle = Math.max(outThrottle, 0.95);
    }

    return {
      throttle: clamp(outThrottle, 0, 1),
      brake: clamp(outBrake, 0, 1),
      steer: clamp(outSteer, -1, 1),
      shiftUp,
      shiftDown,
      nitro,
    };
  }
}
