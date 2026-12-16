/**
 * An issue row shows a robot and a spinning dot while its agent works (#659, #995), in the same columns as every other
 * row, so the list reads as a table (#961). A session reset (/clear) never restarts an agent that finished (#1461). Seen
 * through Claude Code with tf's mod, with the issues in the sync's store (#3396).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { openPull, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const issue = (
  number: number,
  title: string,
  createdAt: string,
  labels: string[] = [],
) => ({
  [`issues/${number}.json`]: {
    number,
    title,
    body: '',
    state: 'open',
    labels,
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/${number}`,
    createdAt,
  },
});

// Open issues #91, with `labels`, and #90 in the store, and GitHub answering nothing.
const world = async (labels: string[] = []) => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    ...issue(91, 'Open and in review', '2026-12-14T00:00:00Z', labels),
    ...issue(90, 'Open since last week', '2026-12-07T00:00:00Z'),
  });
  return { cwd, github };
};

// #91's agent finished: its worktree's state file says so.
const finishedWorld = async () => {
  const made = await world();
  const dir = path.join(made.cwd, '.worktrees/issue-91');
  git(made.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-91');
  const stateFile = path.join(dir, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
  return { ...made, stateFile };
};

// Pull request #92 from issue-91 closes #91, its head committed long before a comment of Kevin's on it.
const pulledWorld = async () => {
  const made = await trainCheckout(repo, [92], {
    committed: new Date('2026-12-01T00:00:00Z'),
  });
  const sha = made.heads.get(92) ?? '';
  git(made.cwd, 'push', '-q', 'origin', `${sha}:refs/heads/issue-91`);
  const github = await idleGitHub(repo, made.main);
  await seedStore(made.cwd, {
    ...trainStore(made, []),
    ...issue(91, 'Open and in review', '2026-12-14T00:00:00Z'),
    'pull-requests/92.json': openPull(repo, 92, 'issue-91', sha, {
      closes: [91],
      comments: [
        {
          id: 1,
          kind: 'comment',
          author: 'thekevinscott',
          body: 'Please also handle a null input.',
          url: `https://github.com/${repo}/pull/92#issuecomment-1`,
          createdAt: '2026-12-14T12:00:00Z',
          bot: false,
        },
      ],
    }),
    'merge-states.json': {
      pullRequests: [
        {
          number: 92,
          head: sha,
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
        },
      ],
    },
  });
  const stateFile = path.join(
    made.cwd,
    '.worktrees/issue-91/.state/pr/agent.json',
  );
  return { cwd: made.cwd, github, stateFile };
};

let fresh: Awaited<ReturnType<typeof world>>;
let finished: Awaited<ReturnType<typeof finishedWorld>>;
let pulled: Awaited<ReturnType<typeof pulledWorld>>;
beforeAll(async () => {
  [fresh, finished, pulled] = await Promise.all([
    world(['claim']),
    finishedWorld(),
    pulledWorld(),
  ]);
  return async () => {
    await Promise.all([
      fresh.github.stop(),
      finished.github.stop(),
      pulled.github.stop(),
    ]);
  };
});

// curtaincall's own wait polls every 100ms, a tenth of a spec's budget.
const shown = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (!locator.isVisible()) {
        throw new Error(`not shown: ${locator}`);
      }
    },
    { timeout: 1000, interval: 10 },
  );

/** What an issue row shows about its agent. */
describe("An issue row's agent", () => {
  /**
   * #91 is claimed, so its agent starts, and its row shows a robot and a spinner, held to its first frame. The model never
   * answers, so the agent stays at work. #91's title stays in #90's column.
   */
  test('The row of an issue whose agent works shows a robot and a spinning dot, in the same columns', async ({
    terminal,
  }) => {
    const { cwd, github } = fresh;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: { ...github.env, TF_SPIN_FRAME: '0' },
    });
    await shown(term.getByText(/🤖 +◐ #91 Open and in review/));
    const column = (text: string) => term.getByText(text).cells[0]?.col;
    expect(column('#91 Open and in review')).toBe(
      column('#90 Open since last week'),
    );
  });

  /** After /clear the pane comes back and nothing claims #91, whose agent finished (#1461). */
  test('After /clear the mod starts no agent on an issue whose agent finished', async ({
    terminal,
  }) => {
    const { cwd, github, stateFile } = finished;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('/clear');
    await shown(term.getByText('/clear'));
    term.write('\r');
    await shown(term.getByText(/#91 /));
    await new Promise(resolve => {
      setTimeout(resolve, 200);
    });
    expect(
      (await github.writes()).filter(write =>
        /\/issues\/91\/labels$/.test(write),
      ),
    ).toEqual([]);
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      state: 'complete',
    });
  });
});

/**
 * Pull request #92 from `issue-91` closes #91, and a new comment on it starts its agent. The row is #91's, so it shows no
 * robot, but its dot spins while the pull request's agent works (#995). The spinner holds its first frame.
 */
describe("An issue row whose pull request's agent works", () => {
  /** The dot spins on #91's row, though the row shows no robot. */
  test('The dot spins on a row whose pull request has an agent at work, though the row shows no robot', async ({
    terminal,
  }) => {
    const { cwd, github, stateFile } = pulled;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: { ...github.env, TF_SPIN_FRAME: '0' },
    });
    await shown(term.getByText('◐ #91 Open and in review'));
    const [row] = term.getByText('#91 Open and in review').cells;
    expect(
      term.getByText('🤖').cells.filter(cell => cell.row === row?.row),
    ).toEqual([]);
    await expect
      .poll(() => JSON.parse(readFileSync(stateFile, 'utf8')).state, {
        timeout: 250,
        interval: 10,
      })
      .toBe('working');
  });
});
