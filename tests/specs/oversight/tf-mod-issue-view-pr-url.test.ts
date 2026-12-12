/**
 * Where the issue view puts the URL of the pull request that closes the issue (#937). The header row holds only
 * controls, so the URL lives on the PR tab (#993).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { claudeVersion, startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const PR_URL = 'https://github.com/thekevinscott/twilightfactory/pull/95';

const rowOf = (term: ReturnType<typeof startClaude>, text: string) => term.getByText(text).cells[0]?.row;

/** The Esc back row once carried the PR's URL; #993 moved it off so that row holds only its controls. */
test('The issue view keeps the closing pull request URL out of its header row', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('claude-code/issue-view-pr', log), GH_TOKEN: 'gho_mod' }, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  const header = rowOf(term, 'Esc back');
  expect(header).toBeDefined();
  expect(term.getByText(PR_URL).cells.map(({ row }) => row)).not.toContain(header);
});

/** With no closing pull request, no `/pull/` link appears anywhere, so the view never points at the wrong PR (#937). */
test('The issue view shows no pull request URL when none closes the issue', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('claude-code/issue-view', log), GH_TOKEN: 'gho_mod' }, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(/\/pull\//).cells).toEqual([]);
});
