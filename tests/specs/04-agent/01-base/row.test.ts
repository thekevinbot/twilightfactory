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
import { git } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const issue = (number: number, title: string, createdAt: string) => ({
  [`issues/${number}.json`]: {
    number,
    title,
    body: '',
    state: 'open',
    labels: [],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/${number}`,
    createdAt,
  },
});

// Open issues #91 and #90 in the store, and GitHub answering nothing.
const world = async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    ...issue(91, 'Open and in review', '2026-12-14T00:00:00Z'),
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

let fresh: Awaited<ReturnType<typeof world>>;
let finished: Awaited<ReturnType<typeof finishedWorld>>;
beforeAll(async () => {
  [fresh, finished] = await Promise.all([world(), finishedWorld()]);
  return async () => {
    await Promise.all([fresh.github.stop(), finished.github.stop()]);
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
   * `a` on #91 starts its agent, so its row shows a robot and a spinner, held to its first frame. The model never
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
    await shown(term.getByText(/#90 Open since last week/));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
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
