/**
 * Layout of the issue view's tab row: tabs share the Esc back row and a rule separates them from the content (#1018).
 */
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
 * Issue #91 in the claude-code/issue-tabs fixture has pull request #95 open on its branch. Sharing the row saves a line of
 * a short pane.
 */
test('The issue view draws its tabs on the Esc back row, with a rule under them (#1018)', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-tabs', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });

  const [back] = term.getByText('Esc back').cells;
  expect(term.getByText('PR #95').cells[0]?.row).toBe(back?.row);
  const under = term.getBuffer()[(back?.row ?? 0) + 1] ?? [];
  expect(under.slice(back?.col, (back?.col ?? 0) + 100).join('')).toBe('─'.repeat(100));
});
