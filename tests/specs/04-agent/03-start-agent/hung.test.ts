/**
 * What tf's mod does with an issue's agent that goes quiet: past 3/4 of TF_HUNG_MS it asks the agent whether it still
 * works, and past TF_HUNG_MS it stops it, leaving the state file working with no pid so tf starts it again rather than
 * taking the issue for done (#609, #1060). The model here never answers, and TF_HUNG_MS is short. Seen through Claude
 * Code with tf's mod, with claimed issue #91 in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { answeringModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { git } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

let cwd: string;
let env: Record<string, string>;
beforeAll(async () => {
  const made = await checkout(repo);
  ({ cwd } = made);
  const { sha } = made;
  const github = await idleGitHub(repo, sha);
  const model = await answeringModel(github.token, { delayMs: 60_000 });
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Widget',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  git(
    cwd,
    'worktree',
    'add',
    '-q',
    path.join(cwd, '.worktrees/issue-91'),
    '-b',
    'issue-91',
  );
  env = { ...github.env, ...model, TF_HUNG_MS: '100' };
  return () => github.stop();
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

/** An agent whose model never answers. */
describe('A quiet agent', () => {
  /** The stop clears the pid and leaves the state working at one try, so tf starts the agent again. */
  test('is stopped, with its state left working and no pid', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, FULL_WIDTH, { cwd, env });
    const stateFile = path.join(
      cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    const state = () =>
      existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
    await vi.waitFor(
      () => {
        if (state().pid !== undefined || state().state !== 'working') {
          throw new Error(`not stopped: ${JSON.stringify(state())}`);
        }
      },
      { timeout: 1000, interval: 10 },
    );
    expect(state()).toMatchObject({ state: 'working', tries: 1 });
    await shown(term.getByText('tf: stopped the agent on issue #91'));
  });
});
