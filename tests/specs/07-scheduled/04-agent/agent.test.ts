/**
 * A scheduled run uses the same agent machine as issues and PRs, so restarts and delivery work the same way (#1125). Its
 * spec runs `tf run` on a repo with agents on origin/main and a seeded store, then reads the starts tf asks the mod for
 * (#2370, #3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, warmTrain, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);
const YEARLY = '0 0 1 1 *';

/** The subagent tf asks the mod for, named and modelled after its agent (#1925). */
describe('A scheduled agent run', () => {
  /**
   * The subagent is named after the agent, not an issue or PR number, so the mod can find and track it. An agent.json
   * that names a model passes it on, so the mod launches the subagent on it (#1925).
   */
  test('tf asks the mod for a subagent named by its agent, on the model its agent.json names', async () => {
    const checkout = await trainCheckout(repo, []);
    const { cwd } = checkout;
    const agents = {
      qa: { cron: YEARLY },
      review: { cron: YEARLY, model: 'claude-opus-5-5' },
    };
    for (const [name, config] of Object.entries(agents)) {
      mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
      writeFileSync(
        path.join(cwd, 'agents', name, 'agent.json'),
        JSON.stringify({ name, label: name, ...config }),
      );
      writeFileSync(
        path.join(cwd, 'agents', name, 'system.md'),
        `The ${name} agent.\n`,
      );
    }
    git(cwd, 'add', 'agents');
    git(cwd, 'commit', '-q', '-m', 'agents');
    git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(cwd, 'fetch', '-q', 'origin');
    const main = git(cwd, 'rev-parse', 'HEAD');
    const loop = await startTrain(
      { ...checkout, main },
      trainStore({ ...checkout, main }, []),
    );
    const startOf = (name: string) =>
      loop
        .starts()
        .find(request => (request as { name?: string }).name === name) as
        | Record<string, string>
        | undefined;
    const deadline = Date.now() + 800;
    while (!(startOf('qa') && startOf('review')) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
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
