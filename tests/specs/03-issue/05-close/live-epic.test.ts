/**
 * An epic's sub-issues change while tf runs: the last open one closes, moves out, or comes back. tf reads each change
 * from the sync's store as it lands and closes the epic only when none is left open (#1130, #3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore, storedIssue } from '../../../utils/store.ts';
import {
  LOOKED,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const issue = (number: number, fields: Record<string, unknown> = {}) => ({
  [`issues/${number}.json`]: storedIssue(repo, number, fields),
});

// tf has looked at a repository with these issues, then hears of a change to them.
const start = async (issues: Record<string, unknown>) => {
  const checkout = await trainCheckout(repo, []);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    ...issues,
  });
  await settledAfter(loop.output, LOOKED, 10_000);
  const closed = async () =>
    (await loop.github.writes())
      .filter(write => /^PATCH .*\/issues\/\d+$/.test(write))
      .map(write => write.replace(/.*\/issues\//, '#'));
  const change = (changes: Record<string, unknown>) =>
    seedStore(checkout.cwd, changes);
  return { closed, change };
};

/** Epic #130 has #131 closed and #132 still open, so tf left it open. Epic #140 has only #141, open too. */
describe('An open epic with one sub-issue left open', () => {
  let at: Awaited<ReturnType<typeof start>>;
  beforeEach(async () => {
    at = await start({
      ...issue(130),
      ...issue(131, { parent: 130, state: 'closed' }),
      ...issue(132, { parent: 130 }),
      ...issue(140),
      ...issue(141, { parent: 140 }),
    });
  }, 60_000);

  /** Its work is done, so the epic is too. */
  test('It closes the epic when that one closes', async () => {
    expect(await at.closed()).toEqual([]);
    await at.change(issue(132, { parent: 130, state: 'closed' }));
    await until(async () => (await at.closed()).length > 0);
    expect(await at.closed()).toEqual(['#130']);
  });

  /** A sub-issue taken out of the epic no longer holds it open. */
  test('It closes the epic when that one is moved out of it', async () => {
    expect(await at.closed()).toEqual([]);
    await at.change(issue(132));
    await until(async () => (await at.closed()).length > 0);
    expect(await at.closed()).toEqual(['#130']);
  });

  /** One more open sub-issue holds it open. Epic #140, done in the same change, closes, so tf has looked at both. */
  test('It leaves the epic open when another is added as that one closes', async () => {
    await at.change({
      ...issue(133, { parent: 130 }),
      ...issue(132, { parent: 130, state: 'closed' }),
      ...issue(141, { parent: 140, state: 'closed' }),
    });
    await until(async () => (await at.closed()).length > 0);
    expect(await at.closed()).toEqual(['#140']);
  });
});
