// Runs `once` every `intervalMs`. A cycle asked for while one runs waits for a whole cycle after it, so its caller sees
// what it just wrote.
export const scheduler = (once: () => Promise<void>, intervalMs: number) => {
  let running: Promise<void> | undefined;
  let queued: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const done = () => {
    running = undefined;
    if (!(stopped || queued)) {
      timer = setTimeout(() => void cycle(), intervalMs);
    }
  };

  const begin = () => {
    clearTimeout(timer);
    running = once().then(done, done);
    return running;
  };

  const cycle = (): Promise<void> => {
    if (queued) {
      return queued;
    }
    if (!running) {
      return begin();
    }
    queued = running.then(() => {
      queued = undefined;
      return stopped ? undefined : begin();
    });
    return queued;
  };

  return {
    cycle,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
};
