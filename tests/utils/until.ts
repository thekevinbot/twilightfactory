// biome-ignore lint/plugin: the one loop that polls for an event.
import { setTimeout as sleep } from 'node:timers/promises';
import { TestRunner } from 'vitest';

// Between two looks: some looks start a git process, so not every few milliseconds.
const EVERY_MS = 20;

// Kept back from a test's second, so the wait that ran out fails it and says what it waited for.
const SPARE_MS = 40;
const HOOK_MS = 30_000;

// For a page's own waits, which take one number for the whole test.
export const SOON_MS = 950;

// What the running test has left of its second. A wait with a shorter limit of its own fails on a slow machine where the
// test would still have passed. Hooks have limits of their own.
export const timeLeft = () => {
  const test = TestRunner.getCurrentTest();
  return test?.meta.bodyAt === undefined
    ? HOOK_MS
    : test.meta.bodyAt + test.timeout - SPARE_MS - performance.now();
};

// Looks with `read` until `done` or `ms` have passed, and gives what it last read.
export const polled = async <T>(
  read: () => Promise<T> | T,
  done: (value: T) => boolean,
  ms = timeLeft(),
): Promise<T> => {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await sleep(EVERY_MS);
    value = await read();
  }
  return value;
};

// Whether `found` came true within `ms`.
export const until = (
  found: () => Promise<boolean> | boolean,
  ms = timeLeft(),
) => polled(found, Boolean, ms);

// What `run` gives once it stops failing, or its error after `ms`.
export const retried = async <T>(run: () => Promise<T>, ms = timeLeft()) => {
  const last = await polled(
    () =>
      run().then(
        value => ({ value }),
        (error: unknown) => ({ error }),
      ),
    result => 'value' in result,
    ms,
  );
  if ('error' in last) {
    throw last.error;
  }
  return last.value;
};

// Whether tf printed `from`, a line or an offset in its output, and then finished all it was doing. What it hasn't done by then it won't do unasked.
export const settledAfter = (
  output: () => string,
  from: RegExp | number,
  ms = timeLeft(),
) =>
  until(() => {
    const at = typeof from === 'number' ? from : output().search(from);
    return at >= 0 && /^settled: /m.test(output().slice(at));
  }, ms);
