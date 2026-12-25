/**
 * A scheduled run uses the same agent machine as issues and PRs, so restarts and delivery work the same way (#1125). Its
 * spec runs `tf run` on a repo with agents on origin/main and a seeded store, then reads the starts tf asks the mod for
 * (#2370, #3396).
 */
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentsOnMain } from '../../../utils/scheduled.ts';
import { startTrain, warmTrain, trainStore } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const YEARLY = '0 0 1 1 *';
warmTrain(repo, {
  onMain: agentsOnMain({
    qa: { cron: YEARLY },
    review: { cron: YEARLY, model: 'claude-opus-5-5' },
  }),
});

/** The subagent tf asks the mod for, named and modelled after its agent (#1925). */
describe('A scheduled agent run', () => {
  /**
   * The subagent is named after the agent, not an issue or PR number, so the mod can find and track it. An agent.json
   * that names a model passes it on, so the mod launches the subagent on it (#1925).
   */
  test('tf asks the mod for a subagent named by its agent, on the model its agent.json names', async () => {
    const checkout = await trainCheckout(repo, []);
    const loop = await startTrain(checkout, trainStore(checkout, []));
    const startOf = (name: string) =>
      loop
        .starts()
        .find(request => (request as { name?: string }).name === name) as
        | Record<string, string>
        | undefined;
    await until(() => Boolean(startOf('qa') && startOf('review')));
    const qa = startOf('qa');
    expect(qa).toMatchObject({ kind: 'agent', name: 'qa' });
    expect(qa?.model).toBeUndefined();
    expect(path.basename(qa?.dir ?? '')).toBe('agent-qa');
    expect(qa?.stateFile).toBe(
      path.join(qa?.dir ?? '', '.state/scheduled/agent.json'),
    );
    expect(startOf('review')).toMatchObject({
      kind: 'agent',
      name: 'review',
      model: 'claude-opus-5-5',
    });
  });
});
