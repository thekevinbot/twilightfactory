import { afterAll, onTestFinished, TestRunner } from 'vitest';

const pending: (() => unknown)[] = [];
afterAll(async () => {
  for (const stop of pending.splice(0).reverse()) {
    await stop();
  }
}, 60_000);

// Runs `stop` when the test ends, or when the file does if called from a beforeAll.
export const whenDone = (stop: () => unknown) => {
  if (TestRunner.getCurrentTest()) {
    onTestFinished(async () => {
      await stop();
    });
  } else {
    pending.push(stop);
  }
};
