export interface NetemConfig {
  oneWayDelayMs: number;
  jitterMs: number;
  lossProb: number; // 0..1 (e.g. 0.02 for 2%)
}

interface QueuedPacket<T> {
  deliverAtMs: number;
  payload: T;
}

/**
 * Deterministic-seedable network emulator for testing packet loss, RTT, and jitter.
 */
export class NetemQueue<T> {
  private readonly queue: QueuedPacket<T>[] = [];
  private rngState = 0x12345678;

  constructor(
    public config: NetemConfig = { oneWayDelayMs: 75, jitterMs: 8, lossProb: 0.02 },
    seed = 0x12345678
  ) {
    this.rngState = seed >>> 0;
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  public send(nowMs: number, payload: T): boolean {
    if (this.config.lossProb > 0 && this.rand() < this.config.lossProb) {
      return false; // packet dropped
    }
    const jitter = (this.rand() * 2 - 1) * this.config.jitterMs;
    const delay = Math.max(0, this.config.oneWayDelayMs + jitter);
    this.queue.push({ deliverAtMs: nowMs + delay, payload });
    return true;
  }

  public drain(nowMs: number): T[] {
    const out: T[] = [];
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i]!.deliverAtMs <= nowMs) {
        out.push(this.queue[i]!.payload);
        this.queue.splice(i, 1);
      }
    }
    // Preserve chronological order if multiple packets arrive in same tick
    return out.reverse();
  }
}
