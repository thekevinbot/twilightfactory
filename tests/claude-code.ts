import type { TerminalFactory } from 'curtaincall/vitest';

export const startClaude = (terminal: TerminalFactory, cwd: string, mod: string, env: Record<string, string>) =>
  terminal(`env -C ${cwd} claude --plugin-dir ${mod}`, { env });
