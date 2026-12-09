let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (ev: MessageEvent<{ cmd?: string; intervalMs?: number }>) => {
  if (ev.data?.cmd === 'start') {
    if (timer !== null) clearInterval(timer);
    const ms = Math.max(8, Math.min(50, ev.data.intervalMs ?? 16));
    timer = setInterval(() => {
      self.postMessage(1);
    }, ms);
  } else if (ev.data?.cmd === 'stop') {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }
};
