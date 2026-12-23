/**
 * Building the train: a tick merges each open pull request into `train` on main and opens its pull request with
 * auto-merge on (#1818). The train is tested by its "Train tests" run alone (#1978), each batch gets a pull request of
 * its own (#3510), and an empty train never holds back a culprit's fix (#2065). Read from the sync's copy of GitHub
 * (#3396).
 */
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import {
  git,
  land,
  pushCommit,
  pushTrain,
  trainCheckout,
} from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { refreshMs: 100 });
const failed = { status: 'completed', conclusion: 'failure' };

interface Sent {
  method: string;
  absoluteUrl: string;
  body: string;
}

// Polls `found` every 25ms for up to `ms`.
const until = async (found: () => Promise<boolean> | boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!(await found()) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
  return found();
};

const opened = (sent: Sent[], head: string) =>
  sent.find(
    ({ method, absoluteUrl, body }) =>
      method === 'POST' &&
      absoluteUrl.endsWith('/pulls') &&
      JSON.parse(body).head === head,
  );

const closed = (sent: Sent[], number: number) =>
  sent.some(
    ({ method, absoluteUrl, body }) =>
      method === 'PATCH' &&
      absoluteUrl.endsWith(`/pulls/${number}`) &&
      JSON.parse(body).state === 'closed',
  );

const autoMerge = (sent: Sent[]) =>
  sent
    .filter(({ absoluteUrl }) => absoluteUrl.endsWith('/graphql'))
    .map(({ body }) => JSON.parse(body))
    .find(({ query }) => /enablePullRequestAutoMerge/.test(query))?.variables;

/** A tick on open pull requests and no train builds one (#1818). */
describe('A train tick', () => {
  /**
   * The train is main plus one merge commit per open pull request, so it tests the batch exactly as it would land. Its
   * own pull request gets auto-merge, since a green train is the only thing that moves main.
   */
  test('It builds train from main with both heads and opens its pull request with auto-merge on', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const { origin, heads, main } = checkout;
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    });
    expect(
      await until(
        async () => autoMerge(await github.requests()) !== undefined,
        800,
      ),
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
    const sent = await github.requests();
    expect(JSON.parse(opened(sent, 'train')?.body ?? '{}')).toMatchObject({
      head: 'train',
      base: 'main',
    });
    expect(autoMerge(sent)).toEqual({
      pullRequestId: expect.stringMatching(/^PR_\d+$/),
      mergeMethod: 'MERGE',
    });
  });

  /** The train's pull request runs "Train tests", so tf dispatches no tests.yml run of its own on the train (#1978). */
  test('It dispatches no tests.yml run for the train it opened', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    });
    await until(
      async () => opened(await loop.github.requests(), 'train') !== undefined,
      800,
    );
    const ticks = await trainTicks(loop.output, 0, 0);
    expect(await trainTicks(loop.output, ticks + 1, 400)).toBeGreaterThan(
      ticks,
    );
    expect(
      (await loop.github.writes()).filter(write =>
        write.endsWith('/dispatches'),
      ),
    ).toEqual([]);
  });

  /** tf judges a train by its "Train tests" run alone, so a passing tests.yml run on the same head doesn't land it. */
  test('It splits a train whose "Train tests" run failed, though a tests.yml run on its head passed', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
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
    expect(await checkout.pushed('split-40-b', 800)).not.toBe('');
  });

  /**
   * Train #40 carried #12 and failed, and #12 has since left. tf rebuilds the train with #15, the next batch: it closes
   * #40 and opens a new train pull request, so a failure of the new batch splits under the new number (#3510).
   */
  test('It closes the pull request of a failed train rebuilt with the next batch and opens a new one', async () => {
    const checkout = await trainCheckout(repo, [12, 15]);
    const sha = pushTrain(
      checkout.cwd,
      checkout.main,
      new Map([[12, checkout.heads.get(12) ?? '']]),
      'train',
    );
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 15),
        { number: 40, head: 'train', sha },
      ]),
      'runs/900.json': trainRun(repo, 900, 'train', sha, failed),
    });
    const ok = await until(async () => {
      const sent = await github.requests();
      return closed(sent, 40) && opened(sent, 'train') !== undefined;
    }, 800);
    expect(ok).toBe(true);
  });
});

/**
 * A train with nothing to carry, as when its lone rider is held as the culprit on a quiet repo, holds nothing beyond
 * main. Whether GitHub closes a pull request whose head equals its base is unconfirmed, so tf closes it: an empty
 * train pull request left open would sit with no tests, and the culprit's fix would wait on it (#2065).
 */
describe('An empty train', () => {
  /** With the culprit held and nothing else waiting, the train is rebuilt on main and tf closes its pull request. */
  test('It empties the train and closes its pull request when its lone rider failed it and is held', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const { github } = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, failed),
    });
    // tf closes the pull request before it pushes, so the new train shows a moment after.
    expect(
      await until(
        async () =>
          closed(await github.requests(), 40) &&
          checkout.branch('train') === checkout.main,
        800,
      ),
    ).toBe(true);
  });

  /** Once the empty train's pull request is closed, the culprit's pushed fix rides the next train. */
  test("It puts a held culprit's pushed fix on a train once the empty train's pull request is closed", async () => {
    const checkout = await trainCheckout(repo, [12]);
    const { cwd, main, heads } = checkout;
    pushTrain(cwd, main, heads, 'culprit-12');
    git(cwd, 'push', '-q', '--force', 'origin', `${main}:refs/heads/train`);
    const fixed = pushCommit(
      cwd,
      heads.get(12) ?? '',
      'refs/pull/12/head',
      'fix-12.txt',
    );
    await startTrain(
      checkout,
      trainStore(checkout, [{ ...feeder(checkout, 12), sha: fixed }]),
    );
    expect(
      await until(() => {
        try {
          git(
            checkout.origin,
            'merge-base',
            '--is-ancestor',
            fixed,
            'refs/heads/train',
          );
          return true;
        } catch {
          return false;
        }
      }, 800),
    ).toBe(true);
  });

  /** The open train's only rider closed, so its rebuild merges nothing and leaves nothing out (#2379). */
  test('It closes the open train pull request once its only rider closed, and opens none', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const { github, output } = await startTrain(checkout, {
      ...trainStore(checkout, [{ number: 40, head: 'train', sha }]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, failed),
    });
    // tf closes the pull request before it pushes, so the new train shows a moment after.
    expect(
      await until(
        async () =>
          closed(await github.requests(), 40) &&
          checkout.branch('train') === checkout.main,
        800,
      ),
    ).toBe(true);
    await trainTicks(output, (await trainTicks(output, 0, 0)) + 1, 300);
    expect(opened(await github.requests(), 'train')).toBeUndefined();
  });

  /** The only rider is already in main, as when another train landed it, and the run was cancelled (#2232, #2462). */
  test('It closes the open train pull request once its only rider merged into main, and opens none', async () => {
    const checkout = await trainCheckout(repo, [12]);
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads, 'train');
    const main = land(
      checkout.cwd,
      checkout.heads.get(12) ?? '',
      'Merge pull request #12',
    );
    const moved = { ...checkout, main };
    const { github, output } = await startTrain(moved, {
      ...trainStore(moved, [
        feeder(moved, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/7.json': trainRun(repo, 7, 'train', sha, {
        status: 'completed',
        conclusion: 'cancelled',
      }),
    });
    // tf closes the pull request before it pushes, so the new train shows a moment after.
    expect(
      await until(
        async () =>
          closed(await github.requests(), 40) &&
          checkout.branch('train') === main,
        800,
      ),
    ).toBe(true);
    await trainTicks(output, (await trainTicks(output, 0, 0)) + 1, 300);
    expect(opened(await github.requests(), 'train')).toBeUndefined();
  });
});
