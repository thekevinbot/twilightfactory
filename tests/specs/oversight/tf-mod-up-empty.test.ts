/**
 * Up from an empty prompt reaches the pane even when there are no open issues (#1082).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * With no open issues, Up from an empty prompt still gives the pane the keys, on the status row (#1082): Enter there
 * opens the status's run menu. Before, there was no row to land on and the keys stayed in the prompt.
 */
test('Up from an empty prompt with no open issues rings the status row', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/up-empty', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/🟢.*release/)).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText(/passing(?= +review)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('trigger plain run')).toBeVisible({ timeout: 15_000 });
}, 60_000);
