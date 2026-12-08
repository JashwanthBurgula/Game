import type { KartConfig, KartTelemetry } from '@apex/shared';

export class KartAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Engine nodes
  private oscPrimary: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscWhine: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private whineGain: GainNode | null = null;

  // Tire squeal nodes
  private tireGain: GainNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;

  // Rumble & Wind noise nodes
  private rumbleGain: GainNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;

  public muted = false;
  public initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Noise buffer (2 seconds looped) for tire squeal, wind, and gravel/kerb rumble
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // 1. Engine waveshaper + resonant exhaust filter
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 256 - 1;
      curve[i] = ((3 + 12) * x * 20 * (Math.PI / 180)) / (Math.PI + 12 * Math.abs(x));
    }
    shaper.curve = curve;

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 3.2;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.0;

    const oscPrimary = ctx.createOscillator();
    oscPrimary.type = 'sawtooth';
    oscPrimary.frequency.value = 55;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 27.5;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.55;

    oscPrimary.connect(shaper);
    oscSub.connect(subGain);
    subGain.connect(shaper);
    shaper.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    // EV / gearbox whine
    const oscWhine = ctx.createOscillator();
    oscWhine.type = 'sine';
    oscWhine.frequency.value = 240;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.0;
    oscWhine.connect(whineGain);
    whineGain.connect(master);

    // 2. Tire squeal
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;
    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1150;
    tireFilter.Q.value = 7.5;
    const tireGain = ctx.createGain();
    tireGain.gain.value = 0;
    tireSrc.connect(tireFilter);
    tireFilter.connect(tireGain);
    tireGain.connect(master);

    // 3. Kerb / Gravel Rumble
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = noiseBuf;
    rumbleSrc.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 135;
    rumbleFilter.Q.value = 2.0;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0;
    rumbleSrc.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(master);

    // 4. Wind rush
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.8;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    oscPrimary.start();
    oscSub.start();
    oscWhine.start();
    tireSrc.start();
    rumbleSrc.start();
    windSrc.start();

    this.oscPrimary = oscPrimary;
    this.oscSub = oscSub;
    this.oscWhine = oscWhine;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;
    this.whineGain = whineGain;
    this.tireGain = tireGain;
    this.tireFilter = tireFilter;
    this.rumbleGain = rumbleGain;
    this.rumbleFilter = rumbleFilter;
    this.windGain = windGain;
    this.windFilter = windFilter;
    this.initialized = true;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public triggerHorn(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    oscA.frequency.setValueAtTime(415, t);
    oscB.frequency.setValueAtTime(523.25, t);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(920, t);
    filter.Q.value = 1.6;

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.24, t + 0.02);
    gain.gain.setValueAtTime(0.22, t + 0.19);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.30);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    oscA.start(t);
    oscB.start(t);
    oscA.stop(t + 0.32);
    oscB.stop(t + 0.32);
  }

  public update(tel: KartTelemetry, cfg: KartConfig, throttle: number): void {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;

    // 1. Engine RPM & load mapping per powertrain
    if (cfg.drivetrainType === 'electric') {
      const freq = 140 + (tel.rpm / Math.max(1, cfg.redlineRpm)) * 950;
      this.oscPrimary?.frequency.setTargetAtTime(55, t, 0.04);
      this.oscSub?.frequency.setTargetAtTime(28, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.015, t, 0.04);
      this.oscWhine?.frequency.setTargetAtTime(freq, t, 0.03);
      this.whineGain?.gain.setTargetAtTime(0.04 + throttle * 0.09 + (tel.speedKmh / 100) * 0.05, t, 0.04);
    } else {
      // 4-stroke fires half as often as 2-stroke per RPM
      const strokeFactor = cfg.id === 'rookie-rental' ? 1 / 95 : 1 / 52;
      const baseFreq = Math.max(24, tel.rpm * strokeFactor);
      const revStutter = tel.revLimiterActive && Math.floor(t * 28) % 2 === 0 ? 0.3 : 1.0;

      this.oscPrimary?.frequency.setTargetAtTime(baseFreq, t, 0.025);
      this.oscSub?.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.025);
      this.engineFilter?.frequency.setTargetAtTime(
        260 + (tel.rpm / cfg.redlineRpm) * 1450 + throttle * 650,
        t,
        0.03
      );
      this.engineGain?.gain.setTargetAtTime(
        (0.11 + throttle * 0.16 + (tel.rpm / cfg.redlineRpm) * 0.08) * revStutter,
        t,
        0.025
      );

      // Subtle transmission whine for 6-speed sequential gearbox
      if (cfg.drivetrainType === 'sequential') {
        this.oscWhine?.frequency.setTargetAtTime(220 + tel.speedKmh * 6.5, t, 0.04);
        this.whineGain?.gain.setTargetAtTime(0.018 * (tel.speedKmh / 120), t, 0.04);
      } else {
        this.whineGain?.gain.setTargetAtTime(0, t, 0.04);
      }
    }

    // 2. Tire slip squeal
    let maxSlip = 0;
    let roughFactor = 0;
    for (const w of tel.wheels) {
      if (!w.contact) continue;
      const latSlip = Math.max(0, Math.abs(w.slipAngleDeg) - 5.5) / 14;
      const lonSlip = Math.max(0, Math.abs(w.slipRatio) - 0.16) / 0.7;
      const s = Math.min(1, Math.max(latSlip, lonSlip));
      if (s > maxSlip) maxSlip = s;

      if (w.surface === 'kerb') roughFactor = Math.max(roughFactor, 0.85);
      else if (w.surface === 'gravel' || w.surface === 'grass') roughFactor = Math.max(roughFactor, 0.65);
      else if (w.surface === 'cobblestone') roughFactor = Math.max(roughFactor, 0.55);
    }

    const speedGate = Math.min(1, tel.speedKmh / 15);
    this.tireGain?.gain.setTargetAtTime(maxSlip * speedGate * 0.22, t, 0.04);
    this.tireFilter?.frequency.setTargetAtTime(980 + maxSlip * 520, t, 0.04);

    // 3. Kerb / Gravel rumble
    this.rumbleGain?.gain.setTargetAtTime(roughFactor * speedGate * 0.35, t, 0.03);
    this.rumbleFilter?.frequency.setTargetAtTime(85 + tel.speedKmh * 1.4, t, 0.03);

    // 4. Wind rush (+ nitro jet surge)
    const windAmt = Math.max(0, (tel.speedKmh - 30) / 95);
    const nitroBoostAudio = tel.nitroActive ? 0.14 : 0;
    this.windGain?.gain.setTargetAtTime(windAmt * windAmt * 0.22 + nitroBoostAudio, t, 0.04);
    this.windFilter?.frequency.setTargetAtTime(
      350 + tel.speedKmh * 6.5 + (tel.nitroActive ? 850 : 0),
      t,
      0.04
    );
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
