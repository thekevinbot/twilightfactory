const MOST_MS = 5 * 60_000;
// What tf acts on. The others are read rarely, or GitHub may refuse them for good.
const NEEDED = new Set(['main', 'items', 'runs', 'statuses']);

// How long each kind of read waits after it fails: twice as long each time in a row, so a failing one doesn't spend the
// calls every agent shares (#2378).
export const backoff = (intervalMs: number) => {
  const failing = new Map<string, { times: number; until: number; since: string; error: string }>();
  return {
    waits: (family: string) => (failing.get(family)?.until ?? 0) > Date.now(),
    failed: (family: string, error: unknown) => {
      const before = failing.get(family);
      const times = (before?.times ?? 0) + 1;
      failing.set(family, {
        times,
        until: Date.now() + Math.min(intervalMs * 2 ** times, Math.max(intervalMs, MOST_MS)),
        since: before?.since ?? new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      });
    },
    worked: (family: string) => failing.delete(family),
    // Since when a read tf needs has failed, and why. One failure is common, so it takes two in a row.
    down: () => {
      const [first] = [...failing]
        .filter(([family, { times }]) => NEEDED.has(family) && times > 1)
        .map(([, failure]) => failure)
        .sort((a, b) => a.since.localeCompare(b.since));
      return first && { since: first.since, error: first.error };
    },
  };
};
