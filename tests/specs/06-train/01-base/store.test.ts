/** The train machine reads its pull requests, their merge states and main's runs from the sync's copy of GitHub, never from tf's own reads (#3386, #3396). */
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, onTestFinished, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { openPull, trainCheckout, trainRules } from '../../../utils/train.ts';

const repo = 'acme/widgets';

// tf's loop on a train checkout whose store holds pull request 12, open, with `mergeable` as GitHub computed it.
const start = async (mergeable: 'MERGEABLE' | 'CONFLICTING') => {
  const checkout = await trainCheckout(repo, [12]);
  const head = checkout.heads.get(12) ?? '';
  const github = await idleGitHub(repo, checkout.main);
  await seedStore(checkout.cwd, {
    ...trainRules,
    'main.json': { branch: 'main', sha: checkout.main },
    'runs/1.json': mainRun(1, checkout.main),
    [`statuses/${checkout.main}.json`]: { sha: checkout.main, statuses: [] },
    'pull-requests/12.json': openPull(repo, 12, 'issue-12', head),
    'merge-states.json': {
      pullRequests: [
        { number: 12, head, mergeable, mergeStateStatus: 'CLEAN' },
      ],
    },
  });
  const loop = await runLoop(checkout.cwd, github.env);
  onTestFinished(async () => {
    loop.stop();
    await github.stop();
  });
  return { ...checkout, github };
};

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await sleep(50);
  }
};

describe('A pull request waiting for a train', () => {
  /** The store says pull request 12 merges cleanly, so tf builds a train with it and pushes it to origin. */
  test('It builds a train from a pull request only the store lists', async () => {
    const { branch } = await start('MERGEABLE');
    await waitFor(() => branch('train') !== '', 900);
    expect(branch('train')).not.toBe('');
  });

  /** The store says pull request 12 conflicts, so there is nothing to build a train with (#1905). */
  test('It builds and opens no train when no pull request can ride one', async () => {
    const { branch, github } = await start('CONFLICTING');
    await sleep(700);
    expect(branch('train')).toBe('');
    expect(
      (await github.writes()).filter(write => write.endsWith('/pulls')),
    ).toEqual([]);
  });
});
