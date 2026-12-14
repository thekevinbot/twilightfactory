/**
 * The status row's dot cell stays blank while main is passing (#991).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/** A passing main draws no dot beside its green status, only the emoji (#991). */
test('The status row leaves the dot cell blank while main is passing', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/green-recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/🟢.*release/)).toBeVisible({ timeout: 15_000 });
  const [state] = term.getByText('🟢').cells;
  const row = rowText(term, state?.row ?? 0);
  expect(row).not.toMatch(/[◯●]/);
}, 60_000);
