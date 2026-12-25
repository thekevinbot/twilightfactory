/**
 * A held culprit: a failed train of one pull request names it the culprit and holds it on `culprit-<N>` while its agent
 * works. The pull requests behind it move on without it, and it rides again once its agent pushes or main moves (#1961,
 * #1992, #2052, #2580). Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { seedStore } from '../../../utils/store.ts';
import {
  feeder,
  LOOKED,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import {
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { commitsOn, rebuilt, ridersOn } from '../../../utils/train-outcome.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// Train #40 holds only #12, and its run 9 failed just now. The other pull requests wait behind it. `moved` lands a
// commit on main while the train is tested.
const held = async (pulls: number[], { moved = false } = {}) => {
  const checkout = await trainCheckout(repo, pulls);
  const sha = pushTrain(
    checkout.cwd,
    checkout.main,
    new Map([[12, checkout.heads.get(12) ?? '']]),
  );
  const main = moved
    ? pushCommit(checkout.cwd, checkout.main, 'refs/heads/main', 'later.txt')
    : checkout.main;
  // The store with each pull request in `pushed` at its new head.
  const files = (pushed = new Map<number, string>()) => ({
    ...trainStore({ ...checkout, main }, [
      ...pulls.map(pull => ({
        ...feeder(checkout, pull),
        sha: pushed.get(pull) ?? checkout.heads.get(pull) ?? '',
      })),
      { number: 40, head: 'train', sha },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', sha, {
      status: 'completed',
      conclusion: 'failure',
      updatedAt: new Date().toISOString(),
    }),
  });
  const loop = await startTrain(checkout, files());
  return { checkout, main, sha, loop, files };
};

type Held = Awaited<ReturnType<typeof held>>;

// The same, started in a hook, which ends once tf has looked at its trains and `ready` holds. On a slow machine tf's
// start alone takes most of a test's second.
const heldInHook = (
  pulls: number[],
  options: { moved?: boolean },
  ready: (start: Held) => Promise<unknown>,
) =>
  given(async () => {
    const found = await held(pulls, options);
    await ready(found);
    await settledAfter(found.loop.output, LOOKED, 10_000);
    return found;
  });

const holding = ({ checkout }: Held) => checkout.pushed('culprit-12', 10_000);

// tf closes the pull request of a train with nothing left on it, then puts its branch back on main.
const emptied = ({ checkout, main }: Held) =>
  until(() => checkout.branch('train') === main, 10_000);
const closedTrain = (sha: string) => ({
  'pull-requests/40.json': openPull(repo, 40, 'train', sha, {
    state: 'closed',
  }),
});

/** While its agent works, the culprit stays off train and the pull requests behind it move on. */
describe('A held culprit with #15 waiting', () => {
  const start = heldInHook([12, 15], {}, holding);

  /** The next train is built from the waiting pull requests, and the culprit is left off it. */
  test('It rebuilds train with the waiting #15 and without culprit #12', async () => {
    const { checkout, sha } = start();
    await rebuilt(checkout, 'train', sha);
    expect(ridersOn(checkout, 'train')).toEqual([15]);
  });
});

/** Nothing waits behind the culprit, so its train has nothing left to carry. */
describe('A held culprit alone', () => {
  const start = heldInHook([12], {}, holding);

  /**
   * tf looks at its trains again after the hold, as someone renames #12. The culprit still gets no fix train pull request
   * and its hold stays put, so its failed head isn't tested again (#1961, #2580). With #12 held, the failed train has nothing left on it, so its pull request closes. Its agent's
   * start is in 05-pull-request/04-agent/culprit-task.test.ts.
   */
  test('It holds culprit #12 at the head that failed with no pull request of its own, and closes the emptied train #40', async () => {
    const { checkout, sha, loop } = start();
    expect(checkout.branch('culprit-12')).toBe(sha);
    const before = loop.output().length;
    const since = () => loop.output().slice(before);
    await seedStore(checkout.cwd, {
      'pull-requests/12.json': openPull(
        repo,
        12,
        'issue-12',
        checkout.heads.get(12) ?? '',
        { title: 'Renamed' },
      ),
    });
    expect(await settledAfter(since, LOOKED)).toBe(true);
    const writes = await loop.pullWrites();
    expect(writes.filter(write => write.startsWith('POST'))).toEqual([]);
    expect(writes).toContain(
      `PATCH https://api.github.com/repos/${repo}/pulls/40`,
    );
    expect(checkout.branch('culprit-12')).toBe(sha);
  });
});

/** What puts a held culprit back on a train, once tf holds it and has closed the train it was alone on. */
describe('Releasing a held culprit', () => {
  const lone = heldInHook([12], {}, emptied);

  /**
   * A culprit that failed only on flaky specs gets no commit from its agent. Main moving on releases it, to be tested
   * with the new main rather than at the head that failed (#1992).
   */
  test('It releases culprit #12 onto a train built on main once main gains a commit', async () => {
    const { checkout, sha, files } = lone();
    expect(checkout.branch('culprit-12')).not.toBe('');
    const later = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'later.txt',
    );
    await seedStore(checkout.cwd, {
      ...files(),
      ...closedTrain(sha),
      'main.json': { branch: 'main', sha: later },
      [`statuses/${later}.json`]: { sha: later, statuses: [] },
    });
    await until(
      () =>
        commitsOn(checkout.origin, 'train').has(later) &&
        ridersOn(checkout, 'train').length > 0,
    );
    expect(checkout.branch('culprit-12')).toBe('');
    expect(commitsOn(checkout.origin, 'train')).toContain(later);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
  });

  /**
   * The usual way out: its agent pushes a fix. That push alone frees it, so the fix rides the next train even on a quiet
   * repo where main never moves (#2052).
   */
  test('It puts culprit #12 back on train once its agent pushes a fix', async () => {
    const { checkout, sha, files } = lone();
    expect(checkout.branch('culprit-12')).not.toBe('');
    const fixed = pushCommit(
      checkout.cwd,
      checkout.heads.get(12) ?? '',
      'refs/heads/issue-12',
      'fix-12.txt',
    );
    await seedStore(checkout.cwd, {
      ...files(new Map([[12, fixed]])),
      ...closedTrain(sha),
    });
    checkout.heads.set(12, fixed);
    await until(() => ridersOn(checkout, 'train').length > 0);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
  });
});

/** Main gained a commit while the culprit's train was tested, so it is behind main when it fails. */
describe('A culprit whose train failed behind main', () => {
  const start = heldInHook([12, 15], { moved: true }, holding);

  /**
   * Main often gains a commit while a train is tested. The hold lasts until the failed train is rebuilt without its
   * culprit, or tf would hold and release #12 forever while #15 waits behind it (#1961, #1992).
   */
  test('It still moves #15 on without culprit #12 when main gained a commit before the run failed', async () => {
    const { checkout, main } = start();
    await until(() => ridersOn(checkout, 'train').includes(15));
    expect(ridersOn(checkout, 'train')).toEqual([15]);
    expect(commitsOn(checkout.origin, 'train')).toContain(main);
  });
});

/** Main gained a commit while a train of the culprit alone was tested, and tf has already emptied that train. */
describe('A lone culprit whose emptied train closes', () => {
  const start = heldInHook([12], { moved: true }, emptied);

  /**
   * With nothing waiting, tf empties the failed train onto the main that moved. Once the sync reads that its pull request
   * closed, the culprit itself rides next, tested on that main (#1992).
   */
  test('It puts lone culprit #12 on a train built on the newer main when main gained a commit before the run failed', async () => {
    const { checkout, main, sha, files } = start();
    expect(checkout.branch('train')).toBe(main);
    await seedStore(checkout.cwd, {
      ...files(),
      ...closedTrain(sha),
    });
    await rebuilt(checkout, 'train', main);
    expect(commitsOn(checkout.origin, 'train')).toContain(main);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
  });
});
