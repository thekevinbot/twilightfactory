/**
 * Agents work an epic's sub-issues, never the epic, so no agent starts on an epic from the pane (#1028). Pressing `a` on
 * an epic's row claims it (#1134). Seen through Claude Code with tf's mod, with the epic in the sync's store (#3396).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, expect } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';

const issue = (
  number: number,
  title: string,
  more: Record<string, unknown> = {},
) => ({
  number,
  title,
  body: '',
  state: 'open',
  labels: [],
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
  ...more,
});

let cwd: string;
let github: Awaited<ReturnType<typeof idleGitHub>>;
beforeAll(async () => {
  const made = await checkout(repo);
  ({ cwd } = made);
  github = await idleGitHub(repo, made.sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha: made.sha },
    'runs/1.json': mainRun(1, made.sha),
    [`statuses/${made.sha}.json`]: { sha: made.sha, statuses: [] },
    'issues/120.json': issue(120, 'Nest the pane'),
    'issues/121.json': issue(121, 'Draw the nest', { parent: 120 }),
  });
  return github.stop;
});

const waitFor = async (done: () => Promise<boolean>, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** The bar leaves `a start an agent` off an epic's row, and `a` there adds claim to the epic and makes no worktree. */
test("It leaves a off the bar on an epic's row, and a there claims it and starts no agent", async ({
  terminal,
}) => {
  const term = await startClaude(terminal, FULL_WIDTH, {
    cwd,
    env: github.env,
  });
  await expectTerminal(term.getByText(/#120 Nest the pane/)).toBeVisible();
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible();
  expect(term.getByText('a start an agent').cells).toEqual([]);
  term.write('a');
  const claimed = async () =>
    (await github.writes()).some(write =>
      /^POST .*\/issues\/120\/labels$/.test(write),
    );
  await waitFor(claimed, 300);
  expect(await claimed()).toBe(true);
  expect(existsSync(path.join(cwd, '.worktrees/issue-120'))).toBe(false);
});
