/**
 * Under trains, main's ruleset must require "Train tests", or a pull request could land beside the train (#1877). tf
 * sets that up itself, from the sync's copy of the rulesets (#3398).
 */
import { expect, test } from 'vitest';
import { answerRulesets, oldRules } from '../../../utils/rulesets.ts';
import {
  startTrain,
  trainStore,
  trainTicks,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
// GitHub's own id for a repository's admins.
const ADMINS = {
  actor_id: 5,
  actor_type: 'RepositoryRole',
  bypass_mode: 'always',
};
warmTrain(repo, { refreshMs: 100 });

/**
 * The rule tf writes requires the train's check and no longer the one trains replaced. It doesn't ask for branches up to
 * date, so a green train lands though main moved (#2462). GitHub replaces the whole ruleset with what tf sends, so who
 * may bypass it goes along, as do its other rules. Later looks find it in place and write nothing more (#3398).
 */
test('tf makes main’s ruleset require "Train tests" once, without up-to-date branches', async () => {
  const checkout = await trainCheckout(repo, []);
  const { github, output } = await startTrain(
    checkout,
    {
      ...trainStore(checkout, []),
      'rulesets.json': [{ ...oldRules[0], bypass_actors: [ADMINS] }],
    },
    {
      answer: api =>
        answerRulesets(api, repo, [{ status: 200, jsonBody: { id: 1 } }]),
    },
  );
  expect(await trainTicks(output, 3)).toBeGreaterThanOrEqual(3);
  const sent = (await github.requests()).filter(({ absoluteUrl }) =>
    absoluteUrl.includes('/rulesets'),
  );
  expect(sent.map(({ method }) => method)).toEqual(['PUT']);
  const written = JSON.parse(sent[0]?.body ?? '{}');
  expect(written.bypass_actors).toEqual([ADMINS]);
  expect(written.rules).toContainEqual({ type: 'deletion' });
  expect(written.rules).toContainEqual({
    type: 'required_status_checks',
    parameters: {
      strict_required_status_checks_policy: false,
      required_status_checks: [{ context: 'Train tests' }],
    },
  });
});
