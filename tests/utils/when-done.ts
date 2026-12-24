import { afterAll, onTestFailed, onTestFinished, TestRunner } from 'vitest';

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

// Prints what `read` gives when the running test fails, so a failure on Actions says what tf was doing. A beforeAll has
// no test to watch.
export const printedOnFailure = (what: string, read: () => string) => {
  const test = TestRunner.getCurrentTest();
  if (test) {
    onTestFailed(() => {
      process.stdout.write(`${what} as "${test.name}" failed:\n${read()}\n`);
    });
  }
};
