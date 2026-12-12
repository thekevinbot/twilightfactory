/** The command bar shows the keys that work on the ringed issue row (#978). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const BAR = 'a start an agent';

/**
 * The bar shows only while the ring is on the list, so it never lists keys that do nothing where the ring is (#978).
 */
test('It shows the keys for the ringed issue row on the pane bottom row, and hides them off the list', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('claude-code/issue-view', log), GH_TOKEN: 'gho_mod' }, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BAR).cells).toEqual([]);
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText(BAR)).toBeVisible({ timeout: 15_000 });
  // Up from the list's first row puts the ring on the status row.
  term.write('\x1b[A');
  await expect.poll(() => term.getByText(BAR).cells).toEqual([]);
}, 60_000);

/** Pull request #92 closes #91, so no agent can start on it and the bar must not offer a (#978). */
test('It leaves a off the bar for an issue row an agent cannot start on', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, {
    mod,
    env: { ...proxyEnv('claude-code/issue-view-open-pr', log), GH_TOKEN: 'gho_mod' },
    cols: 160,
    cwd: await gitRepo(),
  });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BAR).cells).toEqual([]);
  // The bar described #91: #90 has no pull request, so a ring there would have offered a.
  await opens(term, 91);
}, 60_000);
