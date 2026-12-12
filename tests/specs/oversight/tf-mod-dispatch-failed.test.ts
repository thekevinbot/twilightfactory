/** The status row shows a refused test dispatch on main (#1343). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * main's head carries tf's error mark from a refused dispatch, so the row says so in place of "tests due", with a
 * fixed label and never GitHub's message (#1343, #835).
 */
test('It shows a failed dispatch of tests on the status row in place of tests due', async ({ terminal }) => {
  const cwd = await gitRepo();
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('run/dispatch-failed', log, 'gho_mod'), TZ: 'UTC' }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/tests dispatch failed/)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('tests due').cells).toEqual([]);
  expect(term.getByText('workflow_dispatch').cells).toEqual([]);
});
