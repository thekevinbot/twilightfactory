/**
 * A search field, hidden by default, that / opens and that narrows the issue list as Kevin types (#1648).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * Typing `last week` hides #91 and keeps #90. Esc closes the field and brings the whole list back, so a search never hides
 * issues for good.
 */
test.skip('/ opens a search field that narrows the list to matching issues, and Esc shows the full list again', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('tf-mod/issue-states', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#90 Open since last week/)).toBeVisible();
  await expectTerminal(term.getByText('Search')).notToBeVisible();
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('/');
  await expectTerminal(term.getByText('Search')).toBeVisible({ timeout: 15_000 });
  // The mod highlights the label as soon as it asks for the ring, before the field has the keys; only the field's cursor,
  // one highlighted blank cell after it while it is empty, shows it does. Typing before that sent the text to the prompt
  // (#2398).
  await expectTerminal(term.getByText('Search ')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('last week');
  await expectTerminal(term.getByText(/#91 Open and in review/)).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#90 Open since last week/)).toBeVisible();
  term.write('\x1b');
  await expectTerminal(term.getByText('Search')).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#90 Open since last week/)).toBeVisible();
}, 60_000);
