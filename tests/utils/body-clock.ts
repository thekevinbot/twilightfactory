import { type RunnerTestCase, TestRunner } from 'vitest';

declare module 'vitest' {
  interface TaskMeta {
    // When the test's body started, after its hooks. Unset outside the body.
    bodyAt?: number | undefined;
  }
}

// Vitest's own runner, which also notes when each body starts, for `timeLeft` in until.ts.
export default class BodyClock extends TestRunner {
  // biome-ignore lint/style/useThisInClassMethods: vitest calls it on the runner.
  async runTask(test: RunnerTestCase) {
    test.meta.bodyAt = performance.now();
    try {
      await TestRunner.getTestFn(test)();
    } finally {
      test.meta.bodyAt = undefined;
    }
  }
}
