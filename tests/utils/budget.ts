// How long `run` takes, in ms.
export const timed = async (run: () => Promise<unknown>) => {
  const started = performance.now();
  await run();
  return Math.round(performance.now() - started);
};

// The median of five runs after one that warms the caches, so one slow start of a process doesn't fail a budget.
export const medianOf = async (run: () => Promise<number>) => {
  await run();
  const runs: number[] = [];
  while (runs.length < 5) {
    runs.push(await run());
  }
  return runs.toSorted((a, b) => a - b)[2] as number;
};
