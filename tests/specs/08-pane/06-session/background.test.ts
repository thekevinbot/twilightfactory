/** Claude Code sessions that run with nobody looking at them, where tf's mod stays off. */
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { claudePool, shown } from '../../../utils/claude-pool.ts';

/**
 * Claude Code keeps a spare process warm for its next background session (#655), and runs background jobs, such as a
 * fork of an earlier session (#663). Both run under a host process whose name tells them apart. The first session in a
 * repository is the one that writes, so one of these could hold Kevin's own session read-only.
 */
describe('A background Claude Code', () => {
  const claude = claudePool({
    tests: 1,
    launch: command =>
      `exec -a "claude bg-pty-host" bash -c "${command}; exit"`,
    started: term =>
      shown(term.getByText('tf: off in a background session'), 30_000),
  });

  /** With no pane, no loop and no reader of GitHub, it can't act or use up the rate limit. */
  test('opens no pane and reads nothing from GitHub', async () => {
    const { github, term } = claude();
    // Nothing on the screen marks a loop that never starts, so give a wrong one time to reach GitHub.
    await sleep(500);
    expect(term.getByText('🟢').cells).toEqual([]);
    const asked = (await github.requests()).map(
      ({ absoluteUrl }) => absoluteUrl,
    );
    expect(asked.filter(url => url.includes('api.github.com'))).toEqual([]);
  });
});
