/** The issue view's layout: an Esc hint in place of a back row, and the ring on its first action (#657). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A back row took a ring stop for what Esc already does, so the view hints Esc and puts the ring on start agent
 * (#657). Enter then starts #91's agent, which only start agent does: on a tab or Esc back it would not.
 */
test('The issue view has no back row: it hints Esc back and opens with the ring on start agent', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('Esc back')).toBeVisible();
  expect(term.getByText('← back').cells).toEqual([]);
  await expectTerminal(term.getByText('start agent')).toBeVisible();
  term.write('\r');
  await expectTerminal(term.getByText(/tf: (?:no )?agent on #91/)).toBeVisible({ timeout: 15_000 });
});
