/**
 * A held culprit: a failed train of one pull request names it the culprit and holds it on `culprit-<N>` while its agent
 * works. The pull requests behind it move on without it, and it rides again once its agent pushes or main moves (#1961,
 * #1992, #2052, #2580). Read from the sync's copy of GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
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
  git,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const WAIT_MS = 800;

const holds = (origin: string, branch: string, sha: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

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
) => {
  let found: Held | undefined;
  beforeEach(async () => {
    found = await held(pulls, options);
    await ready(found);
    await settledAfter(found.loop.output, LOOKED, 10_000);
  }, 60_000);
  return () => {
    if (!found) {
      throw new Error('no held culprit');
    }
    return found;
  };
};

const holding = ({ checkout }: Held) => checkout.pushed('culprit-12', 10_000);

/** While its agent works, the culprit stays off train and the pull requests behind it move on. */
describe('A held culprit with #15 waiting', () => {
  const start = heldInHook([12, 15], {}, holding);

  /** The next train is built from the waiting pull requests, and the culprit is left off it. */
  test('It rebuilds train with the waiting #15 and without culprit #12', async () => {
    const { checkout, sha } = start();
    const { origin, heads } = checkout;
    await until(() => holds(origin, 'train', heads.get(15) ?? ''), WAIT_MS);
    expect(checkout.branch('train')).not.toBe(sha);
    expect(holds(origin, 'train', heads.get(12) ?? '')).toBe(false);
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
    expect(await settledAfter(since, LOOKED, WAIT_MS)).toBe(true);
    const writes = await loop.pullWrites();
    expect(writes.filter(write => write.startsWith('POST'))).toEqual([]);
    expect(writes).toContain(
      `PATCH https://api.github.com/repos/${repo}/pulls/40`,
    );
    expect(checkout.branch('culprit-12')).toBe(sha);
  });
});

/** What puts a held culprit back on a train, once tf holds it. */
describe('Releasing a held culprit', () => {
  const lone = heldInHook([12], {}, holding);

  /**
   * A culprit that failed only on flaky specs gets no commit from its agent. Main moving on releases it, to be tested
   * with the new main rather than at the head that failed (#1992).
   */
  test('It releases culprit #12 onto a train built on main once main gains a commit', async () => {
    const { checkout, files } = lone();
    expect(checkout.branch('culprit-12')).not.toBe('');
    const later = pushCommit(
      checkout.cwd,
      checkout.main,
      'refs/heads/main',
      'later.txt',
    );
    await seedStore(checkout.cwd, {
      ...files(),
      'main.json': { branch: 'main', sha: later },
      [`statuses/${later}.json`]: { sha: later, statuses: [] },
    });
    await until(
      () =>
        holds(checkout.origin, 'train', later) &&
        holds(checkout.origin, 'train', checkout.heads.get(12) ?? ''),
      WAIT_MS,
    );
    expect(checkout.branch('culprit-12')).toBe('');
    expect(holds(checkout.origin, 'train', later)).toBe(true);
    expect(holds(checkout.origin, 'train', checkout.heads.get(12) ?? '')).toBe(
      true,
    );
  });

  /**
   * The usual way out: its agent pushes a fix. That push alone frees it, so the fix rides the next train even on a quiet
   * repo where main never moves (#2052).
   */
  test('It puts culprit #12 back on train once its agent pushes a fix', async () => {
    const { checkout, files } = lone();
    expect(checkout.branch('culprit-12')).not.toBe('');
    const fixed = pushCommit(
      checkout.cwd,
      checkout.heads.get(12) ?? '',
      'refs/heads/issue-12',
      'fix-12.txt',
    );
    await seedStore(checkout.cwd, files(new Map([[12, fixed]])));
    await until(() => holds(checkout.origin, 'train', fixed), WAIT_MS);
    expect(holds(checkout.origin, 'train', fixed)).toBe(true);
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
    const { origin, heads } = checkout;
    await until(() => holds(origin, 'train', heads.get(15) ?? ''), WAIT_MS);
    expect(holds(origin, 'train', heads.get(15) ?? '')).toBe(true);
    expect(holds(origin, 'train', main)).toBe(true);
  });
});

/** Main gained a commit while a train of the culprit alone was tested, and tf has already emptied that train. */
describe('A lone culprit whose emptied train closes', () => {
  const start = heldInHook([12], { moved: true }, ({ checkout, main }) =>
    until(() => checkout.branch('train') === main, 10_000),
  );

  /**
   * With nothing waiting, tf empties the failed train onto the main that moved. Once the sync reads that its pull request
   * closed, the culprit itself rides next, tested on that main (#1992).
   */
  test('It puts lone culprit #12 on a train built on the newer main when main gained a commit before the run failed', async () => {
    const { checkout, main, sha, files } = start();
    const { origin, heads } = checkout;
    expect(checkout.branch('train')).toBe(main);
    await seedStore(checkout.cwd, {
      ...files(),
      'pull-requests/40.json': openPull(repo, 40, 'train', sha, {
        state: 'closed',
      }),
    });
    const rides = () =>
      holds(origin, 'train', main) &&
      holds(origin, 'train', heads.get(12) ?? '');
    await until(rides, WAIT_MS);
    expect(rides()).toBe(true);
  });
});
