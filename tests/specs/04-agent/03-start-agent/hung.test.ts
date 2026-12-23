/**
 * What tf's mod does with an issue's agent that goes quiet: past 3/4 of TF_HUNG_MS it asks the agent whether it still
 * works, and past TF_HUNG_MS it stops it, leaving the state file working with no pid so tf starts it again rather than
 * taking the issue for done (#609, #1060). The model here never answers, and TF_HUNG_MS is short. Seen through Claude
 * Code with tf's mod, with claimed issue #91 in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { issue91, storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, shown } from '../../../utils/claude-pool.ts';

/** An agent quiet past the limit, 100 ms here. */
describe('A quiet agent', () => {
  const claude = claudePool({
    tests: 1,
    modelDelayMs: 60_000,
    world: storedWorld(issue91()),
    env: { TF_HUNG_MS: '100' },
  });

  /** The stop clears the pid and leaves the state working at one try, so tf starts the agent again. */
  test('is stopped, with its state left working and no pid', async () => {
    const { cwd, seed } = claude();
    await seed(issue91(['claim']));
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
});

/** An agent quiet for three quarters of the limit. tf asks only in the last quarter, so the limit is 200 ms to leave 50 for it. */
describe('A quiet agent near the limit', () => {
  const claude = claudePool({
    tests: 1,
    modelDelayMs: 60_000,
    world: storedWorld(issue91()),
    env: { TF_HUNG_MS: '200' },
  });

  /** The ask before the stop, shown as a toast (#1060). */
  test('is asked whether it still works before it is stopped', async () => {
    const { seed, term } = claude();
    await seed(issue91(['claim']));
    await shown(term.getByText('tf: pinged the agent on issue #91'), 900);
  });
});
