/**
 * A person reopens an epic that was closed when tf started. It is still an epic: tf counts its sub-issues again, gives
 * it no agent of its own, and doesn't close it while one is open (#1130, #3396). tf starts here on a store that already
 * holds the issues, as after a restart.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore, storedIssue } from '../../../utils/store.ts';
import { LOOKED, startTrain, trainStore } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const issue = (number: number, fields: Record<string, unknown> = {}) => ({
  [`issues/${number}.json`]: storedIssue(repo, number, fields),
});

// Epic #140 is closed, its sub-issue #141 closed and #142 open. Plain issue #150 is closed too.
const start = async () => {
  const checkout = await trainCheckout(repo, []);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    ...issue(140, { state: 'closed' }),
    ...issue(141, { parent: 140, state: 'closed' }),
    ...issue(142, { parent: 140 }),
    ...issue(150, { state: 'closed' }),
  });
  await settledAfter(loop.output, LOOKED, 10_000);
  return { cwd: checkout.cwd, loop };
};

/** tf has looked at the repository once, with epic #140 closed. */
describe('A closed epic that is reopened', () => {
  let at: Awaited<ReturnType<typeof start>>;
  beforeEach(async () => {
    at = await start();
  }, 60_000);

  /** `claim` asks for an agent, but an epic's work is in its sub-issues. Plain issue #150, reopened with it, gets one. */
  test('It gets no agent, even with claim on it', async () => {
    await seedStore(at.cwd, {
      ...issue(140, { labels: ['claim'] }),
      ...issue(150, { labels: ['claim'] }),
    });
    await until(() => at.loop.starts().some(({ number }) => number === 150));
    expect(at.loop.starts().map(({ number }) => number)).toEqual([150]);
  });
});
