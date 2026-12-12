/**
 * Up from an empty prompt reaches the pane even when there are no open issues (#1082).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const COLS = 160;

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * With no open issues, Up from an empty prompt still gives the pane the keys, on the status row (#1082): Enter there
 * opens the status's run menu. Before, there was no row to land on and the keys stayed in the prompt.
 */
test('Up from an empty prompt with no open issues rings the status row', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const env = { ...proxyEnv('claude-code/up-empty', log), GH_TOKEN: 'gho_mod' };
  const term = startClaude(terminal, { mod, env, cols: COLS, cwd: await gitRepo() });
  await expectTerminal(term.getByText(/🟢.*release/)).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText(/passing(?= +review)/)).toBeHighlighted({ timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('trigger plain run')).toBeVisible({ timeout: 15_000 });
}, 60_000);
