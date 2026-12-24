/**
 * Feeders, the pull requests a train carries, when they conflict or change while a train is out (#1799, #1975, #2053).
 * Read from the sync's copy of GitHub (#3396).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import {
  feeder,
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

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

const contains = (origin: string, sha: string, ref: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, ref);
    return true;
  } catch {
    return false;
  }
};

const wait = (ms: number) =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

// The failed train's fix trains, #12 on one and #18 on the other, pushed to origin with their pull requests open.
const halves = ({
  cwd,
  main,
  heads,
}: Awaited<ReturnType<typeof trainCheckout>>) =>
  [
    { number: 41, head: 'split-40-a', pull: 12 },
    { number: 42, head: 'split-40-b', pull: 18 },
  ].map(({ number, head, pull }) => ({
    number,
    head,
    sha: pushTrain(cwd, main, new Map([[pull, heads.get(pull) ?? '']]), head),
  }));

// The body tf sent when it opened the train's pull request, once it has, or undefined after `ms`.
const trainBody = async (
  github: Awaited<ReturnType<typeof startTrain>>['github'],
  ms: number,
) => {
  const deadline = Date.now() + ms;
  const sent = async () =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/pulls'),
      )
      .map(({ body }) => JSON.parse(body))
      .find(({ head }) => head === 'train')?.body as string | undefined;
  while ((await sent()) === undefined && Date.now() < deadline) {
    await wait(25);
  }
  return sent();
};

// Origin's `name` once tf has pushed it away from `from`, or `from` after `ms`.
const movedFrom = async (
  branch: (name: string) => string,
  name: string,
  from: string,
  ms: number,
) => {
  const deadline = Date.now() + ms;
  while (branch(name) === from && Date.now() < deadline) {
    await wait(25);
  }
  return branch(name);
};

/** A feeder GitHub marks as conflicting with main waits for its own agent to resolve it, so the train goes without it. */
describe('A feeder that conflicts with main', () => {
  /** With another feeder open, tf builds the train from that one alone and never names the conflicting one (#1799). */
  test('It leaves a feeder GitHub marks as conflicting off the train it builds', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { origin, main, heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15, 'CONFLICTING'),
      ]),
    );
    const train = await checkout.pushed('train', 800);
    expect(
      [main, heads.get(12) ?? '', heads.get(15) ?? ''].map(sha =>
        contains(origin, sha, train),
      ),
    ).toEqual([true, true, false]);
    const body = (await trainBody(github, 400)) ?? '';
    expect(body).toContain(`#12 at ${heads.get(12)}`);
    expect(body).not.toContain('#15');
  });
});

/**
 * Two feeders that each merge onto main but not onto each other: the build merges the first, aborts the second and
 * lists it as left out in the train pull request's body, so the next tick knows not to rebuild for it (#2053).
 */
describe('A feeder that conflicts with another feeder', () => {
  /** The lower pull request rides; the other is left off `train` and listed under "Left out". */
  test('It merges the first of two clashing feeders and lists the second as left out in the train body', async () => {
    const checkout = await trainCheckout(repo, [12, 15], { clash: [12, 15] });
    const { origin, main, heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    );
    const train = await checkout.pushed('train', 800);
    expect(
      [main, heads.get(12) ?? '', heads.get(15) ?? ''].map(sha =>
        contains(origin, sha, train),
      ),
    ).toEqual([true, true, false]);
    const body = (await trainBody(github, 400)) ?? '';
    const leftOut = body.indexOf("Left out, as they don't merge cleanly:");
    expect(leftOut).toBeGreaterThan(-1);
    expect(body.slice(0, leftOut)).toContain(`#12 at ${heads.get(12)}`);
    expect(body.slice(leftOut)).toContain(`#15 at ${heads.get(15)}`);
  });
});

/**
 * A rider that changes while its failed train waits: a push or a close doesn't rebuild the train. The other riders still
 * split, and the train is rebuilt once every rider has left (#1975).
 */
describe('A feeder that changes mid-train', () => {
  // A failed train of three, #15 pushed since. With `split`, #12 and #18 are already on fix trains of their own.
  const pushedWorld = async (split = false) => {
    const checkout = await trainCheckout(repo, [12, 15, 18]);
    const { cwd, main, heads } = checkout;
    const train = pushTrain(cwd, main, heads);
    const moved = pushCommit(
      cwd,
      heads.get(15) ?? '',
      'refs/pull/15/head',
      'pr-15.txt',
    );
    const files = {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { ...feeder(checkout, 15), sha: moved },
        feeder(checkout, 18),
        { number: 40, head: 'train', sha: train },
        ...(split ? halves(checkout) : []),
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', train, failed),
    };
    return { checkout, files, train, moved };
  };

  // A failed train of three, #15 closed since, and #21 opened behind it.
  const closedWorld = async (split = false) => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 21]);
    const { cwd, main, heads } = checkout;
    const train = pushTrain(
      cwd,
      main,
      new Map([...heads].filter(([pull]) => pull !== 21)),
    );
    const files = {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 18),
        feeder(checkout, 21),
        { number: 40, head: 'train', sha: train },
        ...(split ? halves(checkout) : []),
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', train, failed),
    };
    return { checkout, files, train, moved: '' };
  };

  // The checkout is made in a hook, so a test's second goes to what tf does.
  const inHook = (make: () => ReturnType<typeof pushedWorld>) => {
    let made: Awaited<ReturnType<typeof pushedWorld>> | undefined;
    beforeEach(async () => {
      made = await make();
    }, 60_000);
    return async () => {
      if (!made) {
        throw new Error('no checkout');
      }
      await startTrain(made.checkout, made.files);
      return made;
    };
  };

  // Which of #12, #15 and #18 each half holds, once tf has pushed both.
  const splitOf = async ({
    origin,
    heads,
    pushed,
  }: Awaited<ReturnType<typeof trainCheckout>>) => {
    const tips = [
      await pushed('split-40-a', 800),
      await pushed('split-40-b', 800),
    ];
    return tips.map(tip =>
      [12, 15, 18].filter(pull => contains(origin, heads.get(pull) ?? '', tip)),
    );
  };

  /** Two riders of three are as they were when the train failed. */
  describe('The failed train has not split yet', () => {
    /** #15 has a new head, which no test has seen. */
    describe('One rider pushed', () => {
      const start = inHook(() => pushedWorld());

      /** Of a failed train of three, #15 pushes. #12 and #18 still split, one each. */
      test('It still splits the other riders of a failed train when one pushes', async () => {
        expect(await splitOf((await start()).checkout)).toEqual([[12], [18]]);
      });
    });

    /** #15 is no longer open. */
    describe('One rider closed', () => {
      const start = inHook(() => closedWorld());

      /** Of a failed train of three, #15 closes. #12 and #18 split without it. */
      test('It splits a failed train without its closed rider', async () => {
        expect(await splitOf((await start()).checkout)).toEqual([[12], [18]]);
      });
    });
  });

  /** #12 and #18 are on fix trains of their own, so nobody rides the failed train any more. */
  describe('The other riders have split', () => {
    /** #15 has a new head, which no test has seen. */
    describe('One rider pushed', () => {
      const start = inHook(() => pushedWorld(true));

      /** Once #12 and #18 are on their fix trains, `train` is rebuilt with #15's new head alone. */
      test('It rebuilds with the pushed rider once the others have split', async () => {
        const { checkout, train, moved } = await start();
        const { origin, main, heads, branch } = checkout;
        const rebuilt = await movedFrom(branch, 'train', train, 800);
        expect(
          [main, moved, heads.get(12) ?? '', heads.get(18) ?? ''].map(sha =>
            contains(origin, sha, rebuilt),
          ),
        ).toEqual([true, true, false, false]);
      });
    });

    /** #15 is no longer open. */
    describe('One rider closed', () => {
      const start = inHook(() => closedWorld(true));

      /** Once #12 and #18 are on their fix trains, `train` is rebuilt with #21 alone. */
      test('It rebuilds without the closed rider once every rider has left', async () => {
        const { checkout, train } = await start();
        const { origin, main, heads, branch } = checkout;
        const rebuilt = await movedFrom(branch, 'train', train, 800);
        expect(
          [main, ...[21, 12, 15, 18].map(pull => heads.get(pull) ?? '')].map(
            sha => contains(origin, sha, rebuilt),
          ),
        ).toEqual([true, true, false, false, false]);
      });
    });
  });
});
