/** An issue opened from the pane's list while its agent works: the view shows the agent and leads to its session (#592). */
import { beforeEach, describe, expect, test } from 'vitest';
import { agentAtWork, agentWorld } from '../../../utils/agent-world.ts';
import { claudePool, rung, shown } from '../../../utils/claude-pool.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';

const ROW = '#91 Fix the thing';

/** #91 is claimed and its agent is at work, reading a file over and over. */
describe('An issue whose agent is at work', () => {
  const claude = claudePool({ tests: 1, modelDelayMs: 0, world: agentWorld });
  beforeEach(async () => {
    await agentAtWork(claude());
    const { term } = claude();
    await takeKeys(term, ROW);
    term.write(KEY.enter);
    await shown(term.getByText('The widget breaks on empty input.'), 30_000);
    await shown(term.getByText('agent · running'), 30_000);
  }, 60_000);

  /** With an agent there is nothing to start, so the ring opens on the agent's row and one Enter leads to it (#938). */
  test("It has the ring on the agent, and Enter opens the agent's session", async () => {
    const { term } = claude();
    expect(term.getByText('start agent').cells).toEqual([]);
    await rung(term.getByText('agent · running'));
    term.write(KEY.enter);
    await shown(term.getByText('Message @tf:tf-worker'));
    // Claude Code's footer marks whose session is on screen.
    await shown(term.getByText('● issue #91'));
  });
});
