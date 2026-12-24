/**
 * An issue can arrive with `claim` on it already: tf files a failing main's fixer that way, and so can a person. That
 * asks for the agent now, as adding the label does (#1333), so it starts as soon as the sync stores the issue, not a
 * refresh, up to a minute, later. Read from the sync's copy of GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { seedStore } from '../../../utils/store.ts';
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

const filed = (labels: string[]) => ({
  'issues/12.json': {
    number: 12,
    title: 'Make the widget blue',
    body: '',
    state: 'open',
    labels,
    author: 'thekevinscott',
    url: `https://github.com/${repo}/issues/12`,
    createdAt: new Date().toISOString(),
  },
});

/** tf runs with nothing to do, and has finished its first looks at a repository with no issues. */
describe('An issue filed while tf runs', () => {
  const start = async () => {
    const checkout = await trainCheckout(repo, []);
    const loop = await startTrain(checkout, trainStore(checkout, []));
    await settledAfter(loop.output, LOOKED, 10_000);
    return { cwd: checkout.cwd, loop };
  };
  let at: Awaited<ReturnType<typeof start>>;
  beforeEach(async () => {
    at = await start();
  }, 60_000);

  /** Whoever filed it wants an agent on it, so a wait for tf's next look would only cost time. */
  test('It starts the agent of an issue filed with claim at once', async () => {
    await seedStore(at.cwd, filed(['claim']));
    await until(() => at.loop.starts().length > 0);
    expect(at.loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
  });

  /** Icebox holds an issue back whatever else it is labeled (#2377). */
  test('It starts none for an issue filed with claim and icebox', async () => {
    const { cwd, loop } = at;
    const from = loop.output().length;
    await seedStore(cwd, filed(['claim', 'icebox']));
    await until(() => /^changed: issues$/m.test(loop.output().slice(from)));
    expect(await settledAfter(loop.output, loop.output().length)).toBe(true);
    expect(loop.starts()).toEqual([]);
  });
});
