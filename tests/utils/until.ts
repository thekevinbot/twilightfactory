// biome-ignore lint/plugin: the one loop that polls for an event.
import { setTimeout as sleep } from 'node:timers/promises';

// Between two looks: some looks start a git process, so not every few milliseconds.
const EVERY_MS = 20;

// Looks with `read` until `done` or `ms` have passed, and gives what it last read.
export const polled = async <T>(
  read: () => Promise<T> | T,
  done: (value: T) => boolean,
  ms = 800,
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
export const until = (found: () => Promise<boolean> | boolean, ms = 800) =>
  polled(found, Boolean, ms);

// What `run` gives once it stops failing, or its error after `ms`.
export const retried = async <T>(run: () => Promise<T>, ms = 600) => {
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
  ms = 800,
) =>
  until(() => {
    const at = typeof from === 'number' ? from : output().search(from);
    return at >= 0 && /^settled: /m.test(output().slice(at));
  }, ms);
