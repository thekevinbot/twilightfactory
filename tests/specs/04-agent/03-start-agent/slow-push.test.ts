/**
 * What an ended agent left running is stopped (#3701), but tf's own push of its commits runs in the same worktree. Seen
 * through Claude Code with tf's mod, with #91 in the sync's store (#3396) and a model WireMock answers.
 */
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { agentWorld, issue91 } from '../../../utils/agent-world.ts';
import { claudePool } from '../../../utils/claude-pool.ts';
import { git } from '../../../utils/train-git.ts';

/** A push still on its way to origin when the agent's leftovers are stopped. */
describe('A slow push', () => {
  // Long enough that the agent is marked working before it answers, as every real one is.
  const claude = claudePool({ tests: 1, modelDelayMs: 100, world: agentWorld });

  beforeEach(() => {
    const origin = git(claude().cwd, 'remote', 'get-url', 'origin').trim();
    const hook = path.join(origin, 'hooks/pre-receive');
    writeFileSync(hook, '#!/bin/sh\nsleep 0.2\n');
    chmodSync(hook, 0o755);
  }, 60_000);

  /** Origin takes 200ms to accept a push, and tf still opens the agent's pull request (#3701). */
  test('is not stopped with what the agent left running', async () => {
    const { github, seed } = claude();
    await seed(issue91(['claim']));
    await vi.waitFor(
      async () =>
        expect(await github.writes()).toContainEqual(
          expect.stringMatching(/^POST .*\/pulls$/),
        ),
      { timeout: 900, interval: 10 },
    );
  });
});
