import { existsSync, type FSWatcher, watch } from 'node:fs';
import { afterAll } from 'vitest';

const watchers = new Map<string, { dir: string; watcher: FSWatcher }>();
// What runs when a session moves to a fixture folder of its own, such as restarting the loop on it.
export const switched = new Map<string, () => void>();

// Loads a session's stubs, and again on each change to its fixture: WireMock holds the stubs it was given, so a fixture
// a spec rewrites while tf runs would never reach it.
export const loadAndFollow = (key: string, dir: string, load: () => void) => {
  load();
  const followed = watchers.get(key);
  if (followed?.dir === dir) {
    return;
  }
  followed?.watcher.close();
  if (followed) {
    switched.get(key)?.();
  }
  let pending: NodeJS.Timeout | undefined;
  const watcher = watch(dir, { recursive: true }, () => {
    clearTimeout(pending);
    pending = setTimeout(() => existsSync(dir) && load(), 10);
  });
  watchers.set(key, { dir, watcher });
};

afterAll(() => {
  for (const { watcher } of watchers.values()) {
    watcher.close();
  }
  watchers.clear();
  switched.clear();
});
