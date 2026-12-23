/**
 * Without trains, `merge = "main"`, each pull request lands by itself, so tf must not start any part of the train
 * (#1818). Read from the sync's copy of GitHub (#3396), against a bare origin on disk.
 */
import { expect, test } from 'vitest';
import { oldRules } from '../../../utils/rulesets.ts';
import {
  feeder,
  startTrain,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { merge: 'main', refreshMs: 100 });

/** Two pull requests could ride a train, and main's rules lack the train's check: tf builds nothing and leaves the rules alone (#1818). */
test('Under merge = main, tf builds no train, opens no pull request and leaves main’s ruleset alone', async () => {
  const checkout = await trainCheckout(repo, [12, 15]);
  const { github, output, pullWrites } = await startTrain(checkout, {
    ...trainStore(checkout, [feeder(checkout, 12), feeder(checkout, 15)]),
    'rulesets.json': oldRules,
  });
  expect(await trainTicks(output, 3, 800)).toBeGreaterThanOrEqual(3);
  expect(checkout.branch('train')).toBe('');
  expect(await pullWrites()).toEqual([]);
  expect(
    (await github.writes()).filter(write => write.includes('/rulesets')),
  ).toEqual([]);
});
