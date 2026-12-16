/**
 * Where the agent the pane's `a` key or a claim starts runs: in a worktree an earlier start left behind (#941), marking
 * working a state file an earlier agent left complete (#1169), and named for its issue in Claude Code's agent list
 * (#1719). Seen through Claude Code with tf's mod, with issue #91 in the sync's store (#3396) and a model WireMock
 * answers.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { admin, idleGitHub } from '../../../utils/github.ts';
import { answeringModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { git } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

// A checkout with open issue #91 in the store, with `labels`, and a model that answers after `delayMs`.
const world = async ({
  labels = [] as string[],
  worktree = false,
  delayMs = 0,
  state = undefined as object | undefined,
} = {}) => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const model = await answeringModel(github.token, { delayMs });
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Open and in review',
      body: '',
      state: 'open',
      labels,
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  if (worktree) {
    git(
      cwd,
      'worktree',
      'add',
      '-q',
      path.join(cwd, '.worktrees/issue-91'),
      '-b',
      'issue-91',
    );
  }
  const stateFile = path.join(
    cwd,
    '.worktrees/issue-91/.state/agent/agent.json',
  );
  if (state) {
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state));
  }
  return { cwd, github, stateFile, env: { ...github.env, ...model } };
};

let left: Awaited<ReturnType<typeof world>>;
let listed: Awaited<ReturnType<typeof world>>;
let ended: Awaited<ReturnType<typeof world>>;
let unregistered: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  [left, listed, ended, unregistered] = await Promise.all([
    world({ worktree: true }),
    world({ labels: ['claim'], delayMs: 60_000 }),
    world({
      worktree: true,
      delayMs: 60_000,
      state: { state: 'complete', tries: 1, pid: 1 },
    }),
    world({ worktree: true }),
  ]);
  return async () => {
    await Promise.all(
      [left, listed, ended, unregistered].map(({ github }) => github.stop()),
    );
  };
});

// Claude Code on `at`'s checkout, with `a` pressed on #91's row.
const pressA = async (
  terminal: Parameters<typeof startClaude>[0],
  at: Awaited<ReturnType<typeof world>>,
  plugin?: string,
) => {
  const term = await startClaude(terminal, FULL_WIDTH, {
    cwd: at.cwd,
    env: at.env,
    plugin,
  });
  await shown(term.getByText(/#91 /));
  term.write('\x18');
  term.write('\t');
  await shown(term.getByText('a start an agent'));
  term.write('a');
  return term;
};

const shown = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (!locator.isVisible()) {
        throw new Error(`not shown: ${locator}`);
      }
    },
    { timeout: 1000, interval: 10 },
  );

/** `a` on #91's row, where an earlier start left its worktree and branch. */
describe('The a key on an issue whose worktree exists', () => {
  /**
   * An earlier start left .worktrees/issue-91 and branch issue-91 with no agent in it; the new agent starts there
   * instead of failing (#941). It starts as a tf-worker with tf's brief, which `a` once left out (#1187), even in a
   * repository like this one with no agent types of its own (#1330).
   */
  test("starts the agent there, with tf-worker's brief", async ({
    terminal,
  }) => {
    const term = await pressA(terminal, left);
    await vi.waitFor(
      async () => {
        const { count } = await admin('requests/count', {
          method: 'POST',
          body: JSON.stringify({
            method: 'POST',
            urlPath: '/v1/messages',
            headers: { Authorization: { contains: left.github.token } },
            bodyPatterns: [
              { contains: 'Work on issue #91' },
              { contains: "You are one of twilight factory's (tf's) agents." },
            ],
          }),
        });
        if (count === 0) {
          throw new Error('no tf-worker prompt yet');
        }
      },
      { timeout: 1000, interval: 10 },
    );
    expect(term.getByText(/tf: no agent on #91/).cells).toEqual([]);
  });
});

/** `a` on #91's row, where an earlier agent ended with no commits and left its state file complete. */
describe('The a key on an issue whose earlier agent ended', () => {
  /** The new agent marks the state file working, or tf takes its first commit for a finished delivery (#1169). */
  test('marks the state file working', async ({ terminal }) => {
    await pressA(terminal, ended);
    await vi.waitFor(
      () => {
        if (!readFileSync(ended.stateFile, 'utf8').includes('"working"')) {
          throw new Error('state file not working yet');
        }
      },
      { timeout: 1000, interval: 10 },
    );
  });
});

/** Claimed #91's agent, whose model never answers while the spec looks, so it stays in the list. */
describe("Claude Code's agent list", () => {
  /** The list showed every tf agent by its type, `tf:tf-worker`, so nothing said which issue it was on (#1719, #2046). */
  test('names the agent issue #91, not tf:tf-worker', async ({ terminal }) => {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd: listed.cwd,
      env: listed.env,
    });
    await shown(term.getByText(/issue #91 .*tokens/));
    expect(term.getByText('tf-worker').cells).toEqual([]);
  });
});

// A copy of tf's mod with no tf-worker brief to register; the loop's CLI is the real one beside it.
const modWithoutBrief = () => {
  const mod = fileURLToPath(
    new URL('../../../../packages/twilight-factory/mod', import.meta.url),
  );
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-mod-no-brief-'));
  cpSync(mod, path.join(dir, 'mod'), { recursive: true });
  rmSync(path.join(dir, 'mod/worker/tf-worker.md'));
  symlinkSync(path.join(mod, '../dist'), path.join(dir, 'dist'));
  return path.join(dir, 'mod');
};

/** `a` when the mod can't register its tf-worker agent type. */
describe('The a key with no tf-worker type', () => {
  /** A failed registration says so on the pane with a fixed reason, rather than starting no agent silently (#1485). */
  test("says it couldn't register tf-worker", async ({ terminal }) => {
    const term = await pressA(terminal, unregistered, modWithoutBrief());
    await shown(
      term.getByText("tf: no agent on #91: couldn't register tf-worker"),
    );
  });
});
