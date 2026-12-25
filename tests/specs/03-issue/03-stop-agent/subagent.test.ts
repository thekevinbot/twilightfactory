/**
 * tf's mod carries out tf's stop for an issue's agent: it stops the `issue #N` subagent and drops its pid from the state
 * file, so tf sees no live agent and can start one again (#805, #817). The model never answers here, which is the case
 * #2068 came from. Seen through Claude Code with tf's mod, with the issue in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { claudePerTest, openIssue, shown } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

/** Issue #91 is claimed, so its subagent starts, then it is iceboxed. */
describe("Stopping an issue's subagent", () => {
  const claude = claudePerTest();

  const pid = () => {
    const stateFile = path.join(
      claude().cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    return existsSync(stateFile)
      ? JSON.parse(readFileSync(stateFile, 'utf8')).pid
      : undefined;
  };
  const robot = () => claude().term.getByText(/🤖 +[◐◓◑◒] #91 /);

  beforeEach(async () => {
    const { seed, term } = claude();
    // An issue that opens claimed waits for the minute's tick (#1813), so claim it once tf knows it.
    await seed(openIssue(91, 'Widget'));
    await shown(term.getByText('#91 Widget'), 30_000);
    await seed(openIssue(91, 'Widget', { labels: ['claim'] }));
    await shown(robot(), 30_000);
    await vi.waitFor(
      () => {
        if (pid() === undefined) {
          throw new Error('no pid yet');
        }
      },
      { timeout: 30_000, interval: 10 },
    );
  }, 60_000);

  /**
   * The subagent's pid is in the state file while it works and gone once tf stops it, before the model ever answers
   * (#2068), and the row drops its robot with it (#1334).
   */
  test('A stopped subagent drops its pid from the state file and its robot from the row', async () => {
    await claude().seed(
      openIssue(91, 'Widget', { labels: ['claim', 'icebox'] }),
    );
    await vi.waitFor(
      () => {
        if (pid() !== undefined) {
          throw new Error('pid kept');
        }
        if (robot().isVisible()) {
          throw new Error('robot kept');
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
    expect(pid()).toBeUndefined();
  });
});
