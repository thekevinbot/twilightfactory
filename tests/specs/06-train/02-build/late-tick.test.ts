/**
 * Building a train has a time limit (#2383). GitHub once never answered one call, and tf built no train for two hours
 * without a word, as every later look waited behind it. Here the call is tf's write of main's ruleset, which comes first.
 */
import { describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { answerRulesets, oldRules } from '../../../utils/rulesets.ts';
import {
  feeder,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const LATE = /tf: train: tick did not finish/;
const ENDED = /tf: train: late tick ended/g;

// tf's loop with #12 open, and what it has printed. GitHub answers its writes of main's ruleset with `answers`.
const withAnswers = async (answers: object[]) => {
  const checkout = await trainCheckout(repo, [12]);
  const { output } = await startTrain(
    checkout,
    {
      ...trainStore(checkout, [feeder(checkout, 12)]),
      'rulesets.json': oldRules,
    },
    { answer: api => answerRulesets(api, repo, answers) },
  );
  return { checkout, output };
};

/** GitHub takes the first write and stays silent, then answers the next. tf has given up on the first. */
describe('A train build GitHub never answers', () => {
  warmTrain(repo, {
    refreshMs: 100,
    env: { TF_TRAIN_TICK_MS: '800', TF_GITHUB_STALL_MS: '820' },
  });
  const stalled = given(async () => {
    const tf = await withAnswers([
      { status: 200, fixedDelayMilliseconds: 60_000 },
      { status: 200, jsonBody: { id: 1 } },
    ]);
    await until(() => LATE.test(tf.output()));
    return tf;
  });

  /** tf says the build did not finish, and builds the train on a later look (#2383, #2379). */
  test('tf says it did not finish, and a later look builds the train', async () => {
    const { checkout, output } = stalled();
    expect(output()).toMatch(LATE);
    expect(await checkout.pushed('train')).not.toBe('');
  });
});

/** Every answer comes, but after the time limit, by when a newer look may have built another train. */
describe('A train build whose answer comes too late', () => {
  warmTrain(repo, { refreshMs: 100, env: { TF_TRAIN_TICK_MS: '50' } });
  const late = given(() =>
    withAnswers([{ status: 422, jsonBody: {}, fixedDelayMilliseconds: 150 }]),
  );

  /** The late build wakes and stops there: it pushes no train from what it read before (#2384). */
  test('It pushes nothing once GitHub answers', async () => {
    const { checkout, output } = late();
    const ended = () => output().match(ENDED)?.length ?? 0;
    await until(() => checkout.branch('train') !== '' || ended() >= 2);
    expect(checkout.branch('train')).toBe('');
    expect(ended()).toBeGreaterThanOrEqual(2);
  });
});
