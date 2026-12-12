import { afterAll } from 'vitest';

declare module 'vitest' {
  export interface TaskMeta {
    fixtureMs?: Record<string, number[]>;
  }
}

const fixtureMs: Record<string, number[]> = {};
// biome-ignore lint/style/noDoneCallback: vitest passes afterAll the suite, not a done callback.
afterAll((_context, file) => {
  file.meta.fixtureMs = fixtureMs;
});

export const buildFixture = async <T>(name: string, build: () => T | Promise<T>): Promise<T> => {
  const started = performance.now();
  const built = await build();
  fixtureMs[name] = [...(fixtureMs[name] ?? []), performance.now() - started];
  return built;
};
