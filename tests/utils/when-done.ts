import { afterAll, onTestFinished } from 'vitest';

// Inside a test it ends with the test; from a beforeAll, with the file.
export const whenDone = (done: () => void | Promise<void>) => {
  try {
    onTestFinished(done);
  } catch {
    afterAll(done);
  }
};
