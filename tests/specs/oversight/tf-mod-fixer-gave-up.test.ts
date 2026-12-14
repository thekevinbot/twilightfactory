/** The status row for a failing main whose fixer once asked Kevin (#612). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * The fixer never waits on Kevin (#1481): an old comment where tf asked him on the failing issue leaves the row at
 * fixing.
 */
test('It says fixing in the status row even where tf once asked Kevin on the red issue', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('tf-mod/fixer-asked', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('fixing #93')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('waiting on Kevin').cells).toEqual([]);
});
