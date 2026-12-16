/**
 * The pane's `a` key starts an agent on an issue (#569). It claims the issue, so tf delivers the agent's work (#1131),
 * and the agent gets a worktree of its own, never the main checkout. An issue whose agent finished starts again on one
 * press (#1461, #1463). Seen through Claude Code with tf's mod, with the issues in the sync's store (#3396).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';

// A checkout with open issue #91 in the store; `state` is what its finished agent left, if any.
const world = async (state?: object) => {
  const made = await checkout(repo);
  const { cwd } = made;
  if (state) {
    const file = path.join(
      cwd,
      '.worktrees',
      'issue-91',
      '.state',
      'agent',
      'agent.json',
    );
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(state));
  }
  const github = await idleGitHub(repo, made.sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha: made.sha },
    'runs/1.json': mainRun(1, made.sha),
    [`statuses/${made.sha}.json`]: { sha: made.sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Open and in review',
      body: '',
      state: 'open',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  return { cwd, github };
};

let fresh: Awaited<ReturnType<typeof world>>;
let finished: Awaited<ReturnType<typeof world>>;
let opened: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  [fresh, finished, opened] = await Promise.all([
    world(),
    world({ state: 'complete', tries: 1 }),
    world(),
  ]);
  return async () => {
    await Promise.all([
      fresh.github.stop(),
      finished.github.stop(),
      opened.github.stop(),
    ]);
  };
});

const waitFor = async (done: () => Promise<boolean>, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

// curtaincall's own wait polls every 100ms, a tenth of a spec's budget.
const shown = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (!locator.isVisible()) {
        throw new Error(`not shown: ${locator}`);
      }
    },
    {
      timeout: 1000,
      interval: 10,
    },
  );

const writesTo =
  (github: Awaited<ReturnType<typeof idleGitHub>>, pattern: RegExp) =>
  async () =>
    (await github.writes()).filter(write => pattern.test(write));

/** `a` on issue #91, from its row in the list or from its view. */
describe('Starting an agent from the pane', () => {
  /** a works from the list without opening the issue: it claims #91, and the agent's worktree is its own (#569, #1131). */
  test('a on an issue row claims it and starts its agent in a worktree of its own', async ({
    terminal,
  }) => {
    const { cwd, github } = fresh;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    const claims = writesTo(github, /^POST .*\/issues\/91\/labels$/);
    await waitFor(async () => (await claims()).length > 0, 400);
    const worktree = path.join(cwd, '.worktrees/issue-91');
    expect(await claims()).toHaveLength(1);
    expect(existsSync(worktree)).toBe(true);
    expect(term.getByText('start agent').cells).toEqual([]);
  });

  /** An open issue always gets an agent, so a finished one has no "done" to guard: one press claims it, and no comment goes up (#1250, #1463). */
  test('a on an issue whose agent finished claims it on one press and posts no comment', async ({
    terminal,
  }) => {
    const { cwd, github } = finished;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    const claims = writesTo(github, /^POST .*\/issues\/91\/labels$/);
    await waitFor(async () => (await claims()).length > 0, 400);
    expect(await claims()).toHaveLength(1);
    expect(await writesTo(github, /\/comments$/)()).toEqual([]);
  });

  /** In the issue's own view, its start agent button claims #91 and starts its agent in a worktree of its own (#543). */
  test('a in the open issue view starts its agent from the start agent button', async ({
    terminal,
  }) => {
    const { cwd, github } = opened;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('\r');
    await shown(term.getByText('start agent'));
    term.write('a');
    const claims = writesTo(github, /^POST .*\/issues\/91\/labels$/);
    await waitFor(async () => (await claims()).length > 0, 400);
    expect(await claims()).toHaveLength(1);
    expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(true);
  });
});
