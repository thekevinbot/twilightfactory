/**
 * What an ended agent left running is stopped (#3701), but tf's own push of its commits runs in the same worktree. Seen
 * through Claude Code with tf's mod, with #91 in the sync's store (#3396) and a model WireMock answers.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { agentWorld, issue91, worktreeOf } from '../../../utils/agent-world.ts';
import { claudePerTest } from '../../../utils/claude.ts';
import { git } from '../../../utils/train-git.ts';
import { timeLeft } from '../../../utils/until.ts';

/** A push still on its way to origin when the agent's leftovers are stopped. */
describe('A slow push', () => {
  // Long enough that the agent is marked working before it answers, as every real one is.
  const claude = claudePerTest({ modelDelayMs: 50, world: agentWorld });

  let accept = '';

  beforeEach(async () => {
    const { cwd, seed } = claude();
    const origin = git(cwd, 'remote', 'get-url', 'origin').trim();
    const arrived = path.join(origin, 'arrived');
    accept = path.join(origin, 'accept');
    const hook = path.join(origin, 'hooks/pre-receive');
    writeFileSync(
      hook,
      `#!/bin/sh\ntouch '${arrived}'\nwhile [ ! -e '${accept}' ]; do sleep 0.01; done\n`,
    );
    chmodSync(hook, 0o755);
    // What the agent left running. Its end says the stop has come and gone, with the push still held.
    const left = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        cwd: worktreeOf(cwd, 91),
        detached: true,
        stdio: 'ignore',
      },
    );
    const stopped = once(left, 'exit');
    await seed(issue91(['claim']));
    await vi.waitFor(
      () => {
        if (!existsSync(arrived)) {
          throw new Error('no push reached origin');
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
    await stopped;
  }, 60_000);

  /** Origin holds the push until the stop is over, and tf still opens the agent's pull request (#3701). */
  test('is not stopped with what the agent left running', async () => {
    const { github } = claude();
    writeFileSync(accept, '');
    await vi.waitFor(
      async () =>
        expect(await github.writes()).toContainEqual(
          expect.stringMatching(/^POST .*\/pulls$/),
        ),
      { timeout: timeLeft(), interval: 10 },
    );
  });
});
