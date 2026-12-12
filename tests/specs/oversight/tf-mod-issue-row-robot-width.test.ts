/** Rows with a robot stay aligned when the terminal draws the emoji one column wide (#697). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import type { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { systemdEnv } from '../../utils/user-manager.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const column = (term: ReturnType<typeof startClaude>, text: string) => term.getByText(text).cells[0]?.col;

/**
 * Some terminals draw 🤖 one column wide where Claude Code counts two; Unicode 6's table stands in for one. Rows drawn
 * after the emoji then land a column off and leave stray characters. 84 columns is too narrow for Claude Code to seat
 * the pane unasked, so /twilightfactory opens it (#697).
 */
test('It keeps the robot row title in the column of the other rows when the terminal draws the robot narrow', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = terminal(`env -C ${await gitRepo()} claude --plugin-dir ${mod}`, {
    cols: 84,
    env: { ...systemdEnv(), ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod') },
  });
  // biome-ignore lint/nursery/noDanglingUnderscore: curtaincall sets the width table on its private emulator only.
  (term as unknown as { _screen: { unicode: { activeVersion: string } } })._screen.unicode.activeVersion = '6';
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  term.submit('/twilightfactory');
  await expectTerminal(term.getByText(/tests running/)).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/🤖 +[◐◓◑◒] #91 Worktree/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => column(term, '#91 Worktree')).toBe(column(term, '#90 Open'));
}, 60_000);
