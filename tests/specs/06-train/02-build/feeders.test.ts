/**
 * Feeders, the pull requests a train carries, when they conflict or change while a train is out (#1799, #1975, #2053).
 * Read from the sync's copy of GitHub (#3396).
 */
import { describe, expect, test } from 'vitest';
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
  /** Of a failed train of three, #15 pushes. #12 and #18 split, then `train` is rebuilt with #15's new head alone. */
  test('It still splits the other riders of a failed train when one pushes, then rebuilds with the pushed one', async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18]);
    const { cwd, origin, main, heads } = checkout;
    const train = pushTrain(cwd, main, heads);
    const moved = await pushCommit(
      cwd,
      heads.get(15) ?? '',
      'refs/pull/15/head',
      'pr-15.txt',
    );
    await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { ...feeder(checkout, 15), sha: moved },
        feeder(checkout, 18),
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', train, failed),
    });
    const twelve = await checkout.pushed('split-40-a', 800);
    const eighteen = await checkout.pushed('split-40-b', 400);
    expect(
      [12, 15, 18].map(pull => contains(origin, heads.get(pull) ?? '', twelve)),
    ).toEqual([true, false, false]);
    expect(
      [18, 15, 12].map(pull =>
        contains(origin, heads.get(pull) ?? '', eighteen),
      ),
    ).toEqual([true, false, false]);
    const rebuilt = await movedFrom(checkout.branch, 'train', train, 800);
    expect(
      [main, moved, heads.get(12) ?? '', heads.get(18) ?? ''].map(sha =>
        contains(origin, sha, rebuilt),
      ),
    ).toEqual([true, true, false, false]);
  });

  /** Of a failed train of three, #15 closes. #12 and #18 split without it, then `train` is rebuilt with #21 alone. */
  test('It splits a failed train without its closed rider and rebuilds once every rider has left', async () => {
    const checkout = await trainCheckout(repo, [12, 15, 18, 21]);
    const { cwd, origin, main, heads } = checkout;
    const train = pushTrain(
      cwd,
      main,
      new Map([...heads].filter(([pull]) => pull !== 21)),
    );
    await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        feeder(checkout, 18),
        feeder(checkout, 21),
        { number: 40, head: 'train', sha: train },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', train, failed),
    });
    const twelve = await checkout.pushed('split-40-a', 800);
    const eighteen = await checkout.pushed('split-40-b', 400);
    expect(
      [12, 15, 18].map(pull => contains(origin, heads.get(pull) ?? '', twelve)),
    ).toEqual([true, false, false]);
    expect(
      [18, 15, 12].map(pull =>
        contains(origin, heads.get(pull) ?? '', eighteen),
      ),
    ).toEqual([true, false, false]);
    const rebuilt = await movedFrom(checkout.branch, 'train', train, 800);
    expect(
      [main, ...[21, 12, 15, 18].map(pull => heads.get(pull) ?? '')].map(sha =>
        contains(origin, sha, rebuilt),
      ),
    ).toEqual([true, true, false, false, false]);
  });
});
