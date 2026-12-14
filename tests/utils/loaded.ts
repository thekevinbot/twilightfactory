import { spawn } from 'node:child_process';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { onTestFinished } from 'vitest';
import { systemdEnv } from './user-manager.ts';

// A loaded runner starves Claude Code (#2855): it runs pinned to one core beside busy loops, stopped when the test ends.
export const startLoaded = (terminal: TerminalFactory, cwd: string, mod: string, env: Record<string, string>, { cols = 120, rows = 40 } = {}) => {
  for (let burner = 0; burner < 3; burner += 1) {
    const child = spawn('taskset', ['-c', '0', process.execPath, '-e', 'for(;;){}'], { stdio: 'ignore' });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
  }
  return terminal(`env -C ${cwd} taskset -c 0 claude --plugin-dir ${mod}`, { env: { ...systemdEnv(), ...env }, cols, rows });
};
