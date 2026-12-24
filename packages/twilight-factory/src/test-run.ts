import { randomBytes } from 'node:crypto';
import * as gh from 'twilight-gh';
import { storedEndedBranches } from './actions-runs.js';
import { runFile } from './run-file.js';
import { syncSocket } from './loop-socket.js';
import { firstSync, type StoreEvents, storeEvents } from './store-events.js';
import type { TestResult } from './test-report.js';

// A pr-tests.yml run takes minutes; one that never ends must not hold its ref and its command forever.
const WAIT_MS = 30 * 60 * 1000;

const git = (cwd: string, ...args: string[]) => runFile('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

// The runs' changes from the sync's copy, which the runs watchers and every waiting `tf test` share (#2932).
export const testWatch = (cwd: string) => {
  let source: StoreEvents | undefined;
  return {
    events: () => {
      source ??= storeEvents(cwd);
      return source;
    },
  };
};

interface Remote {
  cwd: string;
  github: ReturnType<typeof gh.client>;
  repo: string;
  events: gh.Events;
}

// `tf test`: pushes `sha` to a throwaway ref, runs pr-tests.yml there with the vitest `args`, hears its end from the
// loop's gh watch and deletes the ref. These runs are not on main, so no machine reads them.
export const testRemotely = async ({ cwd, github, repo, events }: Remote, sha: string, args: string[], waitMs = WAIT_MS): Promise<TestResult> => {
  const ref = `${gh.TEST_REF_PREFIX}${sha.slice(0, 12)}-${randomBytes(3).toString('hex')}`;
  await git(cwd, 'push', '-q', 'origin', `${sha}:refs/heads/${ref}`);
  let stop: () => void = () => undefined;
  try {
    const id = await gh.dispatchTests(github, repo, ref, args);
    void gh.askSync(syncSocket(repo), []);
    // After the dispatch: the watch's first poll comes at once, and the run must already be listed for it.
    const run = await new Promise<gh.TestRun | undefined>(resolve => {
      const timer = setTimeout(() => resolve(undefined), waitMs);
      stop = events.on('test_run.completed', ({ data }) => {
        if (id === undefined ? data.branch !== ref : data.id !== id) {
          return;
        }
        clearTimeout(timer);
        resolve(data);
      });
    });
    if (!run) {
      throw new Error(`no ${gh.PR_WORKFLOW} run on ${ref} ended within ${waitMs / 60_000} minutes`);
    }
    return { conclusion: run.conclusion, url: run.url, failures: run.failures };
  } finally {
    stop();
    await git(cwd, 'push', '-q', 'origin', '--delete', ref).catch(() => undefined);
  }
};

// A loop that exits while `tf test` waits leaves its ref on GitHub, so the next loop deletes those whose run has ended.
export const deleteEndedTestRefs = async (cwd: string) => {
  await firstSync(cwd).ended();
  const branches = await storedEndedBranches(cwd, gh.PR_WORKFLOW, gh.TEST_REF_PREFIX);
  if (branches.length === 0) {
    return;
  }
  const ended = new Set(branches.map(branch => `refs/heads/${branch}`));
  const { stdout } = await git(cwd, 'ls-remote', 'origin', `refs/heads/${gh.TEST_REF_PREFIX}*`);
  const left = stdout.split(/\s+/).filter(word => ended.has(word));
  if (left.length > 0) {
    await git(cwd, 'push', '-q', 'origin', '--delete', ...left);
  }
};
