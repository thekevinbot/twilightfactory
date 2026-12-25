/**
 * An issue can arrive with `claim` on it already: tf files a failing main's fixer that way, and so can a person. That
 * asks for the agent now, as adding the label does (#1333), so it starts as soon as the sync stores the issue, not a
 * refresh, up to a minute, later. Read from the sync's copy of GitHub (#3396).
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
    const before = loop.output().length;
    const since = () => loop.output().slice(before);
    await seedStore(cwd, filed(['claim', 'icebox']));
    expect(await settledAfter(since, /^changed: issues$/m)).toBe(true);
    expect(loop.starts()).toEqual([]);
  });

  /** Someone asked for its agent already, so taking icebox off is all it waits for (#1463). */
  test('It starts the agent once icebox comes off', async () => {
    const { cwd, loop } = at;
    const before = loop.output().length;
    const since = () => loop.output().slice(before);
    await seedStore(cwd, filed(['claim', 'icebox']));
    await settledAfter(since, /^changed: issues$/m);
    await seedStore(cwd, filed(['claim']));
    await until(() => loop.starts().length > 0);
    expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
  });

  /** Taking claim off takes the request back. Issue #13, claimed as icebox comes off #12, shows tf heard of both. */
  test('It starts none once icebox comes off when claim went first', async () => {
    const { cwd, loop } = at;
    const before = loop.output().length;
    const since = () => loop.output().slice(before);
    await seedStore(cwd, filed(['claim', 'icebox']));
    await settledAfter(since, /^changed: issues$/m);
    await seedStore(cwd, filed(['icebox']));
    await seedStore(cwd, {
      ...filed([]),
      'issues/13.json': storedIssue(repo, 13, { labels: ['claim'] }),
    });
    await until(() => loop.starts().some(({ number }) => number === 13));
    expect(loop.starts().map(({ number }) => number)).toEqual([13]);
  });
});
