/**
 * Pull requests Kevin picks on the trains tab start a train holding only them, also when no regular train is open. The
 * ones he left out wait for the next (#2892, #2872, #2732). Asked while a run waits for a runner, tf remembers the pick
 * until one is free.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { feeder, trainRun, trainStore } from '../../../utils/train.ts';
import { git, pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';

const repo = 'acme/widgets';
const WAIT_MS = 800;

/** #12, #13 and #14 wait. The only train is a fix train, and its run waits for a runner. */
describe('Picked pull requests with no train open', () => {
  let split = '';
  const run = (status: string) =>
    trainRun(repo, 9, 'split-40-b', split, { status, conclusion: null });
  const tab = trainsTab(
    repo,
    [12, 13, 14, 15],
    checkout => {
      const { cwd, heads, main } = checkout;
      const riders = new Map([[15, heads.get(15) ?? '']]);
      split = pushTrain(cwd, main, riders, 'split-40-b');
      return {
        ...trainStore(checkout, [
          ...[12, 13, 14, 15].map(number => feeder(checkout, number)),
          { number: 42, head: 'split-40-b', sha: split },
        ]),
        'runs/9.json': run('queued'),
      };
    },
    'section.apart li.cell[data-pull="14"]',
  );
  const opened = async () =>
    (await tab().github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
      )
      .map(({ body }) => JSON.parse(body).head);
  beforeAll(async () => {
    const { page } = tab();
    const status = await page.evaluate(
      async () =>
        (await fetch('/api/train/start?pulls=13,14', { method: 'POST' }))
          .status,
    );
    if (status !== 200) {
      throw new Error(`the site answered ${status}`);
    }
    await page
      .locator('.ask-train .why', { hasText: 'Asked.' })
      .waitFor({ timeout: 20_000 });
  }, 60_000);

  /** The train opens only once its run could start, and #12 stays behind. */
  test('they ride a train of their own once a runner is free', async () => {
    const { checkout, seed } = tab();
    expect(await opened()).toEqual([]);
    await seed({ 'runs/9.json': run('in_progress') });
    await until(async () => (await opened()).length > 0, WAIT_MS);
    expect(await opened()).toEqual(['train']);
    const riders = git(
      checkout.origin,
      'log',
      '--format=%H',
      'refs/heads/train',
    ).split('\n');
    expect(
      [12, 13, 14].filter(number =>
        riders.includes(checkout.heads.get(number) ?? ''),
      ),
    ).toEqual([13, 14]);
  });
});
