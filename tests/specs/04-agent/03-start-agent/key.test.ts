/**
 * Where the agent the pane's `a` key or a claim starts runs: in a worktree an earlier start left behind (#941), and
 * named for its issue in Claude Code's agent list (#1719). Seen through Claude Code with tf's mod, with issue #91 in the
 * sync's store (#3396) and a model WireMock answers.
 */
import path from 'node:path';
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
  return { cwd, github, env: { ...github.env, ...model } };
};

let left: Awaited<ReturnType<typeof world>>;
let listed: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  [left, listed] = await Promise.all([
    world({ worktree: true }),
    world({ labels: ['claim'], delayMs: 60_000 }),
  ]);
  return async () => {
    await Promise.all([left.github.stop(), listed.github.stop()]);
  };
});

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
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd: left.cwd,
      env: left.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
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
