/**
 * When an agent ends, tf's mod runs `tf stop-processes` on its worktree, so nothing the agent started outlives it and
 * holds memory on the box: ten `tf run` loops from one agent's experiments ran for hours after it finished (#3701).
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, onTestFinished, test, vi } from 'vitest';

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
      { timeout: 500, interval: 10 },
    );
    expect(unrelated()).toBe(false);
  });
});
