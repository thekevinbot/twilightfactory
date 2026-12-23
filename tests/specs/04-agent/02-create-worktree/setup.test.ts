/**
 * An agent's worktree gets the repo's install before the agent starts, so its commits pass the lint hook (#1265). Each
 * spec runs `tf run` on issue #12, labeled claim in the sync's store, and reads the worktree it makes (#2370, #3396).
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

const claimed = async (setup: string) => {
  const checkout = await trainCheckout(repo, []);
  appendFileSync(
    path.join(checkout.cwd, '.twilightfactory.toml'),
    `worktree_setup = "${setup}"\n`,
  );
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/12.json': {
      number: 12,
      title: 'Widget',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  return { dir: path.join(checkout.cwd, '.worktrees', 'issue-12'), loop };
};

/** tf makes issue #12's worktree and runs `worktree_setup` from `.twilightfactory.toml` in it. */
describe('A new agent worktree', () => {
  /** The command runs with the new worktree as its working directory, not the main checkout. */
  test('It runs worktree_setup in the new worktree', async () => {
    const { dir } = await claimed('pwd > set-up');
    const ran = path.join(dir, 'set-up');
    await waitFor(() => existsSync(ran), 800);
    expect(readFileSync(ran, 'utf8').trim()).toBe(dir);
  });

  /** A failed install must not leave the worktree without a state file, or the agent machine would never start the agent. */
  test('It still writes the state file and starts the agent when worktree_setup fails', async () => {
    const { dir, loop } = await claimed('exit 3');
    const stateFile = path.join(dir, '.state/agent/agent.json');
    const state = () =>
      existsSync(stateFile)
        ? JSON.parse(readFileSync(stateFile, 'utf8')).state
        : undefined;
    await waitFor(() => state() === 'working', 800);
    expect(loop.output()).toMatch(
      /^agent: start .*"kind":"issue","number":12\b/m,
    );
    expect(state()).toBe('working');
  });
});
