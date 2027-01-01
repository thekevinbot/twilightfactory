/**
 * What tf's mod does with an issue's agent that goes quiet: past 3/4 of TF_HUNG_MS it asks the agent whether it still
 * works, and past TF_HUNG_MS it stops it, leaving the state file working with no pid so tf starts it again rather than
 * taking the issue for done (#609, #1060). The model here never answers, and TF_HUNG_MS is short. Seen through Claude
 * Code with tf's mod, with claimed issue #91 in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  issue91,
  stateFileOf,
  storedWorld,
} from '../../../utils/agent-world.ts';
import { claudePerTest, shown } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

const stateOf = ({ cwd }: Claude) => {
  const file = stateFileOf(cwd, 91);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
};

// Claims #91 and returns once its agent has started. The state stays working after a stop, so this can't miss it.
const starts = async (claude: Claude) => {
  await claude.seed(issue91(['claim']));
  await vi.waitFor(
    () => {
      if (stateOf(claude).state !== 'working') {
        throw new Error('the agent has not started');
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );
};

/** An agent quiet past the limit, 100 ms here. */
describe('A quiet agent', () => {
  const claude = claudePerTest({
    modelDelayMs: 60_000,
    world: storedWorld(issue91()),
    env: { TF_HUNG_MS: '100' },
  });

  beforeEach(() => starts(claude()), 60_000);

  /** The stop clears the pid and leaves the state working at one try, so tf starts the agent again. */
  test('is stopped, with its state left working and no pid', async () => {
    const state = () => stateOf(claude());
    await vi.waitFor(
      () => {
        if (state().pid !== undefined || state().state !== 'working') {
          throw new Error(`not stopped: ${JSON.stringify(state())}`);
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
    expect(state()).toMatchObject({ state: 'working', tries: 1 });
  });
});

/** An agent quiet for three quarters of the limit. tf asks only in the last quarter, so the limit is 400 ms to leave 100 for it. */
describe('A quiet agent near the limit', () => {
  const claude = claudePerTest({
    modelDelayMs: 60_000,
    world: storedWorld(issue91()),
    env: { TF_HUNG_MS: '400' },
  });

  beforeEach(() => starts(claude()), 60_000);

  /** The ask before the stop, shown as a toast (#1060). */
  test('is asked whether it still works before it is stopped', async () => {
    const { term } = claude();
    await shown(term.getByText('tf: pinged the agent on issue #91'), 900);
  });
});
