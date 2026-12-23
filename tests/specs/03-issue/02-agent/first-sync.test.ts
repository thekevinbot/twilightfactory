/**
 * The first read of GitHub in a checkout can end after tf has started. An issue it lists starts its agent as soon as
 * that read ends, not a refresh, up to a minute, later (#3396).
 */
import { expect, test } from 'vitest';
import { until } from '../../../utils/delivery.ts';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

/** tf waits in a checkout with no copy of GitHub yet; then the first read ends, with claimed issue #12 in it. */
test('It starts the agent of claimed #12 once the first read of GitHub ends', async () => {
  const checkout = await trainCheckout(repo, []);
  const loop = await startTrain(checkout, {
    ...trainStore(checkout, []),
    'issues/12.json': {
      number: 12,
      title: 'Make the widget blue',
      body: '',
      state: 'open',
      labels: ['claim'],
      author: 'thekevinscott',
      url: `https://github.com/${repo}/issues/12`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  await until(() => loop.starts().length > 0, 800);
  expect(loop.starts()).toMatchObject([{ kind: 'issue', number: 12 }]);
});
