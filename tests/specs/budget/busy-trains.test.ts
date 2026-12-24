/**
 * The trains tab's view answers in under 0.1 s on a busy repository too (#3660). The loop builds the view again after
 * every change and the page draws what it sends, so a slow view is a board that lags behind the trains (#3396).
 */
import { beforeAll, expect, test } from 'vitest';
import { medianOf, timed } from '../../utils/budget.ts';
import { until } from '../../utils/delivery.ts';
import { feeder, startTrain, trainRun, trainStore } from '../../utils/train.ts';
import { pushTrain, trainCheckout } from '../../utils/train-git.ts';
import { serveWebPane } from '../../utils/web-pane.ts';
import { whenDone } from '../../utils/when-done.ts';

const BUDGET_MS = 100;
const repo = 'acme/widgets';
const RIDING = Array.from({ length: 12 }, (_, index) => 100 + index);
const WAITING = Array.from({ length: 18 }, (_, index) => 200 + index);

let ms = Number.NaN;
let view: { lanes: unknown[]; apart: unknown[] } = { lanes: [], apart: [] };
// Twelve trains testing one pull request each, and eighteen more waiting for the next.
beforeAll(async () => {
  const checkout = await trainCheckout(repo, [...RIDING, ...WAITING]);
  const { cwd, heads, main } = checkout;
  const trains = RIDING.map((rider, index) => {
    const head = index === 0 ? 'train' : `split-${60 + index}-a`;
    const riders = new Map([[rider, heads.get(rider) ?? '']]);
    return {
      number: 41 + index,
      head,
      sha: pushTrain(cwd, main, riders, head),
    };
  });
  const { env } = await startTrain(checkout, {
    ...trainStore(checkout, [
      ...[...RIDING, ...WAITING].map(number => feeder(checkout, number)),
      ...trains,
    ]),
    ...Object.fromEntries(
      trains.map(({ number, head, sha }) => [
        `runs/${900 + number}.json`,
        trainRun(repo, 900 + number, head, sha, {
          status: 'in_progress',
          conclusion: null,
        }),
      ]),
    ),
  });
  const site = await serveWebPane({ cwd, env });
  whenDone(site.stop);
  const route = `${site.url}api/system`;
  await until(async () => (await fetch(route)).ok, 20_000);
  ms = await medianOf(() =>
    timed(async () => {
      view = (await (await fetch(route)).json()) as typeof view;
    }),
  );
}, 60_000);

/** Each train and each waiting pull request once cost the view several git processes of its own, every time (#3396). */
test('The view of twelve trains and eighteen waiting pull requests answers in under 0.1 s', () => {
  expect([view.lanes.length, view.apart.length]).toEqual([12, 18]);
  expect(ms).toBeLessThan(BUDGET_MS);
});
