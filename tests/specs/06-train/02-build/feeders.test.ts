/**
 * Feeders, the pull requests a train carries, when they conflict or change while a train is out (#1799, #1975, #2053).
 * Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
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
import {
  commitsOn,
  openedPulls,
  rebuilt,
  ridersOn,
} from '../../../utils/train-outcome.ts';
import { polled } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

// The failed train's fix trains, #12 on one and #18 on the other, pushed to origin with their pull requests open.
const halves = ({ cwd, main, heads }: Checkout) =>
  [
    { number: 41, head: 'split-40-a', pull: 12 },
    { number: 42, head: 'split-40-b', pull: 18 },
  ].map(({ number, head, pull }) => ({
    number,
    head,
    sha: pushTrain(cwd, main, new Map([[pull, heads.get(pull) ?? '']]), head),
  }));

// The body tf sent when it opened the train's pull request, once it has.
const trainBody = async (
  github: Awaited<ReturnType<typeof startTrain>>['github'],
) => {
  const train = async () =>
    (await openedPulls(github)).find(({ head }) => head === 'train');
  return (await polled(train, Boolean))?.body ?? '';
};

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Whether the train is built on main.
const onMain = ({ origin, main }: Checkout) =>
  commitsOn(origin, 'train').has(main);

/** A pull request made on top of another carries the other's commits, so the two can ride one train (#3396). */
describe('A feeder made on top of another', () => {
  const stacked = given(async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, heads } = checkout;
    const onTop = heads.get(15) ?? '';
    heads.set(12, pushCommit(cwd, onTop, 'refs/pull/12/head', 'pr-12.txt'));
    return checkout;
  });

  /** #12 already brings all of #15's commits, so #15 needs no merge of its own, but the train still lands it. */
  test('It names both on the train and merges the shared commits once', async () => {
    const checkout = stacked();
    const { origin, main, heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    );
    const body = await trainBody(github);
    expect(body).toContain(`#12 at ${heads.get(12)}`);
    expect(body).toContain(`#15 at ${heads.get(15)}`);
    expect(ridersOn(checkout, 'train')).toEqual([12, 15]);
    expect(
      git(origin, 'rev-list', '--merges', '--count', 'train', '--not', main),
    ).toBe('1');
  });
});

/** Two agents can make the same fix, so the second changes nothing once the first is merged in (#3396). */
describe('Two feeders with the same change', () => {
  const alike = given(() => trainCheckout(repo, [12, 15], { same: [12, 15] }));

  /** GitHub closes a pull request as merged once main has its commits, so each still gets a merge of its own. */
  test('It merges both', async () => {
    const checkout = alike();
    const { origin, main, heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    );
    await trainBody(github);
    expect(heads.get(12)).not.toBe(heads.get(15));
    expect(ridersOn(checkout, 'train')).toEqual([12, 15]);
    expect(
      git(origin, 'rev-list', '--merges', '--count', 'train', '--not', main),
    ).toBe('2');
  });
});

/** A feeder GitHub marks as conflicting with main waits for its own agent to resolve it, so the train goes without it. */
describe('A feeder that conflicts with main', () => {
  const two = given(() => trainCheckout(repo, [12, 15]));

  /** With another feeder open, tf builds the train from that one alone and never names the conflicting one (#1799). */
  test('It leaves a feeder GitHub marks as conflicting off the train it builds', async () => {
    const checkout = two();
    const { heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 15, 'CONFLICTING'),
      ]),
    );
    const body = await trainBody(github);
    expect(onMain(checkout)).toBe(true);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
    expect(body).toContain(`#12 at ${heads.get(12)}`);
    expect(body).not.toContain('#15');
  });
});

/**
 * Two feeders that each merge onto main but not onto each other: the build merges the first, aborts the second and
 * lists it as left out in the train pull request's body, so the next tick knows not to rebuild for it (#2053).
 */
describe('A feeder that conflicts with another feeder', () => {
  const clashing = given(() =>
    trainCheckout(repo, [12, 15], { clash: [12, 15] }),
  );

  /** The lower pull request rides; the other is left off `train` and listed under "Left out". */
  test('It merges the first of two clashing feeders and lists the second as left out in the train body', async () => {
    const checkout = clashing();
    const { heads } = checkout;
    const { github } = await startTrain(
      checkout,
      trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    );
    const body = await trainBody(github);
    expect(onMain(checkout)).toBe(true);
    expect(ridersOn(checkout, 'train')).toEqual([12]);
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

  // Made in a hook, so a test's second goes to what tf does.
  const inHook = (make: () => ReturnType<typeof pushedWorld>) => {
    const made = given(make);
    return async () => {
      const world = made();
      await startTrain(world.checkout, world.files);
      return world;
    };
  };

  // Who rides each half, once tf has pushed both. #15 may have a new head since.
  const splitOf = async (checkout: Checkout) => {
    await checkout.pushed('split-40-a');
    await checkout.pushed('split-40-b');
    return ['split-40-a', 'split-40-b'].map(half => ridersOn(checkout, half));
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
        checkout.heads.set(15, moved);
        await rebuilt(checkout, 'train', train);
        expect(onMain(checkout)).toBe(true);
        expect(ridersOn(checkout, 'train')).toEqual([15]);
      });
    });

    /** #15 is no longer open. */
    describe('One rider closed', () => {
      const start = inHook(() => closedWorld(true));

      /** Once #12 and #18 are on their fix trains, `train` is rebuilt with #21 alone. */
      test('It rebuilds without the closed rider once every rider has left', async () => {
        const { checkout, train } = await start();
        await rebuilt(checkout, 'train', train);
        expect(onMain(checkout)).toBe(true);
        expect(ridersOn(checkout, 'train')).toEqual([21]);
      });
    });
  });
});
