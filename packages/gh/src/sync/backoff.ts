const MOST_MS = 5 * 60_000;

// How long each kind of read waits after it fails: twice as long each time in a row, so a failing one doesn't spend the
// calls every agent shares (#2378).
export const backoff = (intervalMs: number) => {
  const failing = new Map<string, { times: number; until: number }>();
  return {
    waits: (family: string) => (failing.get(family)?.until ?? 0) > Date.now(),
    failed: (family: string) => {
      const times = (failing.get(family)?.times ?? 0) + 1;
      failing.set(family, { times, until: Date.now() + Math.min(intervalMs * 2 ** times, Math.max(intervalMs, MOST_MS)) });
    },
    worked: (family: string) => failing.delete(family),
  };
};
