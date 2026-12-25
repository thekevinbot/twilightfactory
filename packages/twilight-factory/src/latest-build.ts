import { setTimeout as sleep } from 'node:timers/promises';

// A read starts the next build and answers with it if it is quick, else with the last one built, so a busy loop never
// holds the pane past its wait (#1231, #1352). Only the first read waits for one. Answering the last one at once showed
// a closed issue open until the pane's next read (#1573).
const QUICK_MS = 500;

export const latest = (build: () => Promise<object>) => {
  let last: { builtAt: string } | undefined;
  let building: Promise<object> | undefined;
  const rebuild = () => {
    building ??= build()
      .then(value => {
        // builtAt lets the pane tell an earlier snapshot from a fresh one (#1238).
        last = { ...value, builtAt: new Date().toISOString() };
        return last;
      })
      .finally(() => {
        building = undefined;
      });
    return building;
  };
  return () => {
    const shown = last;
    const fresh = rebuild();
    if (!shown) {
      return fresh;
    }
    const quick = fresh.catch(() => undefined);
    return Promise.race([quick, sleep(QUICK_MS, undefined, { ref: false })]).then(built => built ?? shown);
  };
};
