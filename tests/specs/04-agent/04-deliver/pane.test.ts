/**
 * What the pane shows and allows between an issue agent's finish and its pull request: the row says delivering (#1316),
 * and `a` starts no agent over commits tf hasn't pushed (#1184). Seen through Claude Code with tf's mod, with issue #91
 * in the sync's store (#3396).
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

// #91's agent finished with a commit in its worktree, and no pull request is open for it.
const world = async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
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
  const dir = path.join(cwd, '.worktrees/issue-91');
  git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-91');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix');
  const stateFile = path.join(dir, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
  return { cwd, github, stateFile };
};

let shows: Awaited<ReturnType<typeof world>>;
let pressed: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  [shows, pressed] = await Promise.all([world(), world()]);
  return async () => {
    await Promise.all([shows.github.stop(), pressed.github.stop()]);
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

/** An issue whose agent finished with commits tf hasn't delivered yet. */
describe('An issue with undelivered commits', () => {
  /** The row says delivering, rather than showing neither an agent nor a pull request (#1316). */
  test('shows delivering on its row', async ({ terminal }) => {
    const { cwd, github } = shows;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 Open and in review.*delivering/));
  });

  /**
   * Starting another agent there would hold the commit back again, so `a` starts none and leaves the state file for tf
   * to deliver (#1184).
   */
  test('starts no agent on the a key', async ({ terminal }) => {
    const { cwd, github, stateFile } = pressed;
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    await shown(term.getByText('tf: no agent on #91: unpushed commits'));
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
      state: 'complete',
      tries: 1,
    });
  });
});
