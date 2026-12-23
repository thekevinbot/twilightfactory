/**
 * What tf's mod does with an issue's agent that goes quiet: past 3/4 of TF_HUNG_MS it asks the agent whether it still
 * works, and past TF_HUNG_MS it stops it, leaving the state file working with no pid so tf starts it again rather than
 * taking the issue for done (#609, #1060). The model here never answers, and TF_HUNG_MS is short. Seen through Claude
 * Code with tf's mod, with claimed issue #91 in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

/** An agent whose model never answers. */
describe('A quiet agent', () => {
  const claude = claudePool({
    tests: 2,
    modelDelayMs: 60_000,
    env: { TF_HUNG_MS: '100' },
  });

  const claimed = async () => {
    const { cwd, seed, term } = claude();
    await seed(openIssue(91, 'Widget'));
    await shown(term.getByText(/#91 /));
    await seed(openIssue(91, 'Widget', { labels: ['claim'] }));
    return { cwd, term };
  };

  /** The stop clears the pid and leaves the state working at one try, so tf starts the agent again. */
  test('is stopped, with its state left working and no pid', async () => {
    const { cwd } = await claimed();
    const stateFile = path.join(
      cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    const state = () =>
      existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
    await vi.waitFor(
      () => {
        if (state().pid !== undefined || state().state !== 'working') {
          throw new Error(`not stopped: ${JSON.stringify(state())}`);
        }
      },
      { timeout: 900, interval: 10 },
    );
    expect(state()).toMatchObject({ state: 'working', tries: 1 });
  });

  /** The ask before the stop, shown as a toast (#1060). */
  test('is asked whether it still works before it is stopped', async () => {
    const { term } = await claimed();
    await shown(term.getByText('tf: pinged the agent on issue #91'), 900);
  });
});
