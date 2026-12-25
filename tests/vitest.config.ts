import { configDefaults, defineConfig, type ViteUserConfig } from 'vitest/config';

// SUITE=budget runs only the timing budgets in tests/specs/budget, which need a runner to themselves (#268).
// SUITE=prose runs only spec-prose, which reads the docs package's parser, in a CI step of its own (#2476).
// Otherwise integration specs only: packages' unit tests are for agents' own use and never run in CI (#2361).
const suites: Record<string, string[]> = {
  budget: ['tests/specs/budget/**/*.test.ts'],
  prose: ['packages/docs/tests/spec-prose.test.ts'],
};
const suite = suites[process.env.SUITE ?? ''];
const budget = process.env.SUITE === 'budget';

// Each dirsql watch holds a libuv pool thread for the life of the process (#1209, #1236). tf opens one checkout,
// but a spec file opens many in one worker, and the default four threads starve every file read.
process.env.UV_THREADPOOL_SIZE ??= '64';

export default defineConfig({
  // mod/tsconfig.json extends a folder Claude Code writes only once it loads the mod, so a spec that imports a mod hook
  // failed to transform on a fresh checkout. No tsconfig here sets an option the transform reads. Vite omits the key from
  // its type but passes it through.
  oxc: { tsconfig: false } as ViteUserConfig['oxc'],
  test: {
    include: suite ?? ['tests/specs/**/*.test.ts'],
    globalSetup: ['tests/mock-claude/build.ts'],
    setupFiles: ['tests/utils/file-end.ts'],
    runner: './tests/utils/body-clock.ts',
    // A worker runs many files, so vitest, the helpers and Chromium load once per worker.
    isolate: false,
    exclude: suite ? configDefaults.exclude : [...configDefaults.exclude, 'tests/specs/budget/**'],
    // Each tf spec starts a multi-threaded tf; on 4 vCPUs, 2 workers cut the tf-spec median ~26% vs 3 for ~12% more wall (#274).
    maxWorkers: '50%',
    passWithNoTests: true,
    // CI runs these on Claude Code itself too, in a job of their own; the rest run only on its mock. Five at most.
    tags: [{ name: 'real', description: 'Holds the mock of Claude Code to the real one: starting, keys, the prompt, agents and /clear.' }],
    // Every test and hook gets 1s; a slow one is the thing to fix, not its limit.
    testTimeout: 1000,
    hookTimeout: 1000,
    // Set only on a train's run, as a stopgap for flakes (#3532).
    retry: Number(process.env.RETRY || 0),
    // One file at a time, so no launch competes with another for the CPU.
    ...(budget ? { fileParallelism: false } : {}),
  },
});
