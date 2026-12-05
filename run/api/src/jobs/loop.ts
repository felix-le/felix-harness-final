// Background loop runner: try/catch around fn, logs, always re-arms, unref'd, stop handle for tests.
export type LoopLog = { error: (...args: unknown[]) => void };
export type LoopHandle = { stop: () => void };

export function runLoop(name: string, fn: () => Promise<void> | void, intervalMs: number, log: LoopLog = console): LoopHandle {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    if (stopped) return;
    timer = setTimeout(tick, intervalMs);
    timer.unref();
  };
  const tick = async () => {
    try {
      await fn();
    } catch (err) {
      try {
        log.error({ loop: name, err: String((err as Error)?.message ?? err) }, 'loop iteration failed');
      } catch {
        /* a broken logger must not kill the loop */
      }
    }
    arm();
  };
  arm();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
