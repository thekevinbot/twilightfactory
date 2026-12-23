/**
 * tf's mod carries out tf's stop for an issue's agent: it stops the `issue #N` subagent and drops its pid from the state
 * file, so tf sees no live agent and can start one again (#805, #817). The model never answers here, which is the case
 * #2068 came from. Seen through Claude Code with tf's mod, with the issue in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

/** Issue #91 is claimed, so its subagent starts, then it is iceboxed. */
describe("Stopping an issue's subagent", () => {
  const claude = claudePool({ tests: 1 });

  /**
   * The subagent's pid is in the state file while it works and gone once tf stops it, before the model ever answers
   * (#2068), and the row drops its robot with it (#1334).
   */
  test('A stopped subagent drops its pid from the state file and its robot from the row', async () => {
    const { cwd, seed, term } = claude();
    await seed(openIssue(91, 'Widget'));
    await shown(term.getByText(/#91 /));
    await seed(openIssue(91, 'Widget', { labels: ['claim'] }));
    const stateFile = path.join(
      cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    const pid = () =>
      existsSync(stateFile)
        ? JSON.parse(readFileSync(stateFile, 'utf8')).pid
        : undefined;
    await vi.waitFor(
      () => {
        if (pid() === undefined) {
          throw new Error('no pid yet');
        }
      },
      { timeout: 900, interval: 10 },
    );
    await seed(openIssue(91, 'Widget', { labels: ['claim', 'icebox'] }));
    await vi.waitFor(
      () => {
        if (pid() !== undefined) {
          throw new Error('pid kept');
        }
        if (term.getByText(/🤖 +[◐◓◑◒] #91 /).isVisible()) {
          throw new Error('robot kept');
        }
      },
      { timeout: 900, interval: 10 },
    );
    expect(pid()).toBeUndefined();
  });
});
