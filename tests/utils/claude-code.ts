import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { onTestFinished } from 'vitest';
import { systemdEnv } from './user-manager.ts';

const packageJson = createRequire(import.meta.url).resolve('@anthropic-ai/claude-code/package.json');
const claude = createRequire(packageJson).resolve(`@anthropic-ai/claude-code-${process.platform}-${process.arch}/claude`);

// First run and the folder's trust already answered, so Claude Code starts at its prompt. The auto mode notice grows
// mid-test on a loaded runner and pushes the pane off screen (#3604).
const configured = (cwd: string, env: Record<string, string>) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-claude-config-'));
  const config = {
    hasCompletedOnboarding: true,
    hasSeenAutoDefaultNotice: true,
    theme: 'dark',
    projects: { [cwd]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
  };
  writeFileSync(path.join(dir, '.claude.json'), JSON.stringify(config));
  return { CLAUDE_CONFIG_DIR: dir, ...systemdEnv(), ...env };
};

interface ClaudeOptions {
  cols?: number;
  rows?: number;
  // The name of the process Claude Code runs under, as a background job runs under `claude bg-pty-host`.
  parent?: string;
  // The name Claude Code's own process goes by, as a background spare's does.
  argv0?: string;
  args?: string[];
}

const command = (mod: string, { parent, argv0, args = [] }: ClaudeOptions) => {
  const line = [claude, '--plugin-dir', mod, ...args].join(' ');
  if (parent) {
    return `bash -c 'exec -a "${parent}" bash -c "${line}; exit"'`;
  }
  return argv0 ? `bash -c 'exec -a "${argv0}" ${line}'` : line;
};

export const startClaude = (terminal: TerminalFactory, cwd: string, mod: string, env: Record<string, string>, options: ClaudeOptions = {}) => {
  const { cols = 120, rows = 40 } = options;
  return terminal(`env -C ${cwd} ${command(mod, options)}`, { env: configured(cwd, env), cols, rows });
};

// A loaded runner starves Claude Code (#2855): it runs pinned to one core beside busy loops, stopped when the test ends.
export const startLoaded = (
  terminal: TerminalFactory,
  cwd: string,
  mod: string,
  env: Record<string, string>,
  { cols = 120, rows = 40 }: { cols?: number; rows?: number } = {},
) => {
  for (let burner = 0; burner < 3; burner += 1) {
    const child = spawn('taskset', ['-c', '0', process.execPath, '-e', 'for(;;){}'], { stdio: 'ignore' });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
  }
  return terminal(`env -C ${cwd} taskset -c 0 ${claude} --plugin-dir ${mod}`, { env: configured(cwd, env), cols, rows });
};
