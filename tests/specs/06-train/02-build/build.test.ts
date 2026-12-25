/**
 * Building the train: a tick merges each open pull request into `train` on main and opens its pull request with
 * auto-merge on (#1818). The train is tested by its "Train tests" run alone (#1978), and each batch gets a pull request
 * of its own (#3510). Read from the sync's copy of GitHub (#3396).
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
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import {
  closedPullOn,
  looksAgain,
  openedPulls,
} from '../../../utils/train-outcome.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const failed = { status: 'completed', conclusion: 'failure' };

interface Sent {
  absoluteUrl: string;
  body: string;
}

const autoMerge = (sent: Sent[]) =>
  sent
    .filter(({ absoluteUrl }) => absoluteUrl.endsWith('/graphql'))
    .map(({ body }) => JSON.parse(body))
    .find(({ query }) => /enablePullRequestAutoMerge/.test(query))?.variables;

/** A tick on open pull requests and no train builds one (#1818). */
describe('A train tick', () => {
  const made = given(() => trainCheckout(repo, [12, 15]));

  /**
   * The train is main plus one merge commit per open pull request, so it tests the batch exactly as it would land. Its
   * own pull request gets auto-merge, since a green train is the only thing that moves main.
   */
  test('It builds train from main with both heads and opens its pull request with auto-merge on', async () => {
    const checkout = made();
    const { origin, heads, main } = checkout;
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    });
    expect(
      await until(async () => autoMerge(await github.requests()) !== undefined),
    ).toBe(true);
    const train = checkout.branch('train');
    const merges = git(
      origin,
      'rev-list',
      '--first-parent',
      '--merges',
      train,
    ).split('\n');
    expect(
      merges.map(merge => git(origin, 'rev-parse', `${merge}^2`)).toSorted(),
    ).toEqual([heads.get(12), heads.get(15)].toSorted());
    expect(
      git(origin, 'rev-list', '--first-parent', '--max-parents=1', train),
    ).toBe(main);
    expect(await openedPulls(github)).toMatchObject([
      { head: 'train', base: 'main' },
    ]);
    expect(autoMerge(await github.requests())).toEqual({
      pullRequestId: expect.stringMatching(/^PR_\d+$/),
      mergeMethod: 'MERGE',
    });
  });

  /** The train's pull request runs "Train tests", so tf dispatches no tests.yml run of its own on the train (#1978). */
  test('It dispatches no tests.yml run for the train it opened', async () => {
    const checkout = made();
    const pulls = [feeder(checkout, 12), feeder(checkout, 15)];
    const { github, output } = await startTrain(
      checkout,
      trainStore(checkout, pulls),
    );
    const sha = await checkout.pushed('train');
    expect(
      await looksAgain(
        checkout.cwd,
        output,
        trainStore(checkout, [...pulls, { number: 41, head: 'train', sha }]),
      ),
    ).toBe(true);
    expect(await openedPulls(github)).toMatchObject([{ head: 'train' }]);
    expect(
      (await github.writes()).filter(write => write.endsWith('/dispatches')),
    ).toEqual([]);
  });
});

/** Its "Train tests" run is what fails it, and its riders decide what comes next (#1978, #3510). */
describe('A failed train', () => {
  // Train #40 carried `riders`, of #12 and #15 pushed.
  const trainOf = (riders: number[]) => async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { cwd, main, heads } = checkout;
    const aboard = riders.map(pull => [pull, heads.get(pull) ?? ''] as const);
    return { checkout, sha: pushTrain(cwd, main, new Map(aboard)) };
  };

  /** Both still open. */
  describe('With both its riders waiting', () => {
    const ofBoth = given(trainOf([12, 15]));

    /** tf judges a train by its "Train tests" run alone, so a passing tests.yml run on the same head doesn't land it. */
    test('It splits a train whose "Train tests" run failed, though a tests.yml run on its head passed', async () => {
      const { checkout, sha } = ofBoth();
      await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 12),
          feeder(checkout, 15),
          { number: 40, head: 'train', sha },
        ]),
        'runs/901.json': {
          ...trainRun(repo, 901, 'train', sha, {
            status: 'completed',
            conclusion: 'success',
          }),
          workflow: 'tests.yml',
          name: 'Tests',
        },
        'runs/902.json': trainRun(repo, 902, 'train', sha, failed),
      });
      expect(await checkout.pushed('split-40-b')).not.toBe('');
    });
  });

  /** #12 has closed, and #15 came after it. */
  describe('With its only rider gone', () => {
    const ofOne = given(trainOf([12]));

    /**
     * Train #40 carried #12 and failed, and #12 has since left. tf rebuilds the train with #15, the next batch: it closes
     * #40 and opens a new train pull request, so a failure of the new batch splits under the new number (#3510).
     */
    test('It closes the pull request of a failed train rebuilt with the next batch and opens a new one', async () => {
      const { checkout, sha } = ofOne();
      const { github } = await startTrain(checkout, {
        ...trainStore(checkout, [
          feeder(checkout, 15),
          { number: 40, head: 'train', sha },
        ]),
        'runs/900.json': trainRun(repo, 900, 'train', sha, failed),
      });
      expect(
        await until(
          async () =>
            (await closedPullOn(github, 40)) &&
            (await openedPulls(github)).length > 0,
        ),
      ).toBe(true);
    });
  });
});
