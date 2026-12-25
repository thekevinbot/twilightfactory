/**
 * What the trains tab says each train came from, for trains deeper in a split or started another way than the ones
 * lineage.test.ts opens in a browser (#2720, #2739). Read from the review site's API, which that tab draws. tf has no
 * record of any of these builds, as after a restart on another machine, so it works each out from the synced runs, the
 * branch names and git (#3396).
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import {
  feeder,
  openPull,
  startTrain,
  trainRun,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { polled } from '../../../utils/until.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';
// A failed build git no longer has, as its train was deleted before this checkout first fetched.
const GONE = 'a'.repeat(40);

warmTrain(repo);

const failed = (id: number, branch: string, sha: string, pull: number) =>
  trainRun(repo, id, branch, sha, {
    conclusion: 'failure',
    pullRequests: [pull],
    updatedAt: '2026-12-14T00:10:00Z',
  });

const testing = (id: number, branch: string, sha: string, pull: number) =>
  trainRun(repo, id, branch, sha, {
    status: 'in_progress',
    conclusion: null,
    pullRequests: [pull],
  });

interface Lane {
  branch: string;
  lineage?: {
    origin: string;
    chain: { number?: number; result: string; members: number[] }[];
  };
}

// The builds arrive one by one: #12 to #14 on the train, its half and its quarter, then #15 and #16 on a train each. tf
// also builds a new regular train, which isn't counted.
const RIDERS = 3 + 2 + 1 + 1 + 1;
const ridersOf = ({ lineage }: Lane) =>
  lineage?.chain.flatMap(({ members }) => members) ?? [];

// Three trains testing at once: a quarter of #40, a half of a train git no longer has, and a fork.
const site = given(async () => {
  const checkout = await trainCheckout(repo, [12, 13, 14, 15, 16]);
  const { cwd, main, heads } = checkout;
  const push = (branch: string, ...pulls: number[]) =>
    pushTrain(
      cwd,
      main,
      new Map(pulls.map(pull => [pull, heads.get(pull) ?? ''])),
      branch,
    );
  const train = push('train', 12, 13, 14);
  const half = push('split-40-a', 12, 13);
  const quarter = push('split-40-ab', 13);
  const orphan = push('split-50-a', 15);
  const fork = push('fork-16', 16);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[12, 13, 14, 15, 16].map(number => feeder(checkout, number)),
      { number: 42, head: 'split-40-ab', sha: quarter },
      { number: 51, head: 'split-50-a', sha: orphan },
      { number: 60, head: 'fork-16', sha: fork },
    ]),
    'pull-requests/40.json': openPull(repo, 40, 'train', train, {
      state: 'closed',
    }),
    'pull-requests/41.json': openPull(repo, 41, 'split-40-a', half, {
      state: 'closed',
    }),
    'pull-requests/50.json': openPull(repo, 50, 'train', GONE, {
      state: 'closed',
    }),
    'runs/900.json': failed(900, 'train', train, 40),
    'runs/941.json': failed(941, 'split-40-a', half, 41),
    'runs/942.json': testing(942, 'split-40-ab', quarter, 42),
    'runs/950.json': failed(950, 'train', GONE, 50),
    'runs/951.json': testing(951, 'split-50-a', orphan, 51),
    'runs/960.json': testing(960, 'fork-16', fork, 60),
  });
  const { url, stop } = await serveWebPane({ cwd, env: loop.env });
  whenDone(stop);
  const lanes = await polled<Lane[]>(
    async () => {
      const response = await fetch(new URL('api/system', url)).catch(
        () => undefined,
      );
      return response?.ok ? (await response.json()).lanes : [];
    },
    seen =>
      seen.filter(({ branch }) => branch !== 'train').flatMap(ridersOf)
        .length === RIDERS,
  );
  return (branch: string) =>
    lanes.find(lane => lane.branch === branch)?.lineage;
});

const summary = (branch: string) => {
  const lineage = site()(branch);
  return {
    origin: lineage?.origin,
    chain: lineage?.chain.map(({ number, result, members }) => ({
      number,
      result,
      members,
    })),
  };
};

/** Trains whose builds tf kept no record of. */
describe('Trains tf has no record of', () => {
  /** A failed half splits again (#1805), so a quarter comes from the half, and the half from the train. */
  test('A quarter names its half, and lists every build down to it', () => {
    expect(summary('split-40-ab')).toEqual({
      origin: 'split from #41 (run 941, failed)',
      chain: [
        { number: 40, result: 'failed', members: [12, 13, 14] },
        { number: 41, result: 'failed', members: [12, 13] },
        { number: 42, result: 'testing', members: [13] },
      ],
    });
  });

  /** With the failed build gone from git, its pull requests are not known, and it is still on the list. */
  test('A half of a build git no longer has still names its train', () => {
    expect(summary('split-50-a')).toEqual({
      origin: 'split from #50 (run 950, failed)',
      chain: [
        { number: 50, result: 'failed', members: [] },
        { number: 51, result: 'testing', members: [15] },
      ],
    });
  });

  /** `tf fork` takes one pull request off the train to test it alone (#2447). */
  test('A fork names the pull request it tests alone', () => {
    expect(summary('fork-16').origin).toBe('fork of #16');
  });
});
