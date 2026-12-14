import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { systemdEnv } from './user-manager.ts';

export const startClaude = (terminal: TerminalFactory, cwd: string, mod: string, env: Record<string, string>, { cols = 120, rows = 40 } = {}) =>
  terminal(`env -C ${cwd} claude --plugin-dir ${mod}`, { env: { ...systemdEnv(), ...env }, cols, rows });
