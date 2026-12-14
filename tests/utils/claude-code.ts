import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TerminalFactory } from 'curtaincall-cli/vitest';

const mod = fileURLToPath(new URL('../../packages/twilight-factory/mod', import.meta.url));

// curtaincall's terminal takes no cwd, so `env -C` sets it.
// Panes draw only in fullscreen.
export const startClaude = async (terminal: TerminalFactory, cols: number) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tf-claude-'));
  return terminal(`env -C ${dir} claude --plugin-dir ${mod}`, {
    cols,
    env: { CLAUDE_CODE_NO_FLICKER: '1', ANTHROPIC_BASE_URL: 'https://anthropic.test', ANTHROPIC_AUTH_TOKEN: 'test' },
  });
};
