// Runs `once` again after each `wait`; `timed` tells such a cycle from one asked for. A cycle asked for while one runs waits for a whole cycle after it, so its caller sees
// what it just wrote.
export const scheduler = (once: (timed: boolean) => Promise<void>, wait: () => number) => {
  let running: Promise<void> | undefined;
  let queued: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const done = () => {
    running = undefined;
    if (!(stopped || queued)) {
      timer = setTimeout(() => void begin(true), wait());
    }
  };

  const begin = (timed = false): Promise<void> => {
    clearTimeout(timer);
    running = once(timed).then(done, done);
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
