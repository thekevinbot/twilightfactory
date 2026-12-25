/**
 * When an agent ends, tf's mod has its worktree's processes stopped, as `tf stop-processes` does, so nothing the agent started outlives it and
 * holds memory on the box: ten `tf run` loops from one agent's experiments ran for hours after it finished (#3701).
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import {
  agentAnswers,
  agentAtWork,
  agentWorld,
  worktreeOf,
} from '../../../utils/agent-world.ts';
import { claudePerTest } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

// A detached process that idles until it is stopped, and whether it has exited.
const idler = (cwd: string, ...args: string[]) => {
  const child: ChildProcess = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)', ...args],
    { cwd, detached: true, stdio: 'ignore' },
  );
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  onTestFinished(() => {
    if (!exited) {
      child.kill('SIGKILL');
    }
  });
  return () => exited;
};

/** `tf stop-processes` on a worktree an agent worked in. */
describe('Stopping an ended agent’s processes', () => {
  /**
   * One process runs in the worktree, and one was started from a script in it while running elsewhere, the way the
   * leftover loops ran from /tmp. Both stop; a process with nothing to do with the worktree keeps running.
   */
  test('stops the processes left running from the worktree, and only those', async () => {
    const worktree = mkdtempSync(path.join(tmpdir(), 'tf-worktree-'));
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'tf-elsewhere-'));
    const inWorktree = idler(worktree);
    const fromWorktree = idler(
      elsewhere,
      path.join(worktree, 'packages/twilight-factory/dist/cli.js'),
      'run',
    );
    const unrelated = idler(elsewhere);
    await promisify(execFile)('tf', ['stop-processes', worktree]);
    await vi.waitFor(
      () => {
        if (!(inWorktree() && fromWorktree())) {
          throw new Error('a worktree process still runs');
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
    expect(unrelated()).toBe(false);
  });
});

/** The same through Claude Code with tf's mod, which asks tf's loop to stop them. */
describe('An agent that leaves a process running', () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });

  beforeEach(() => agentAtWork(claude()), 60_000);

  /** The process stops once the agent on #91 answers, and one in the main checkout keeps running (#3701). */
  test('has it stopped when it ends', async () => {
    const { cwd } = claude();
    const left = idler(worktreeOf(cwd, 91));
    const unrelated = idler(cwd);
    await agentAnswers(claude());
    await vi.waitFor(
      () => {
        if (!left()) {
          throw new Error('the process still runs');
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
    expect(unrelated()).toBe(false);
  });
});
