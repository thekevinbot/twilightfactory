/**
 * The issue view puts its tabs at the top and shows the issue's title and byline only on the Issue tab (#994).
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

const firstRow = (term: ReturnType<typeof startClaude>, text: string) => Math.min(...term.getByText(text).cells.map(({ row }) => row));

/**
 * Issue #91 in the claude-code/issue-tabs fixture is by thekevinbot, labeled bug, with pull request #95 open. On the PR
 * tab the issue's byline would describe the wrong thing, so it goes.
 */
test('The issue view draws its tabs above the issue title and byline, which show only on the Issue tab (#994)', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-tabs', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('thekevinbot · bug')).toBeVisible();
  expect(firstRow(term, 'PR #95')).toBeLessThan(firstRow(term, 'thekevinbot · bug'));

  term.write('2');
  await expectTerminal(term.getByText('https://github.com/thekevinscott/twilightfactory/pull/95')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('thekevinbot · bug').cells).toEqual([]);
});
