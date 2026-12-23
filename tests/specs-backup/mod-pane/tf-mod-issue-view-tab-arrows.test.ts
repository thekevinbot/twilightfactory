/**
 * Left and right arrows switch tabs in the issue view, as well as the number keys (#1019).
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

const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const BODY = 'Last line of the body';
const PR_BODY = 'The pane draws markdown now';
const DIFF_LINE = '+export const draw = (text: string) => markdown(text);';

/**
 * Issue #91 in the claude-code/issue-tabs fixture has pull request #95 and no agent, so its tabs are Issue, PR and Diff.
 * Right past the last tab stays on Diff rather than wrapping or leaving the view.
 */
test.skip('Right and left move between an issue view’s tabs, stopping at the last (#1019)', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-tabs', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText(BODY)).toBeVisible({ timeout: 15_000 });

  term.write(RIGHT);
  await expectTerminal(term.getByText(PR_BODY)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BODY).cells).toEqual([]);

  term.write(RIGHT);
  await expectTerminal(term.getByText(DIFF_LINE)).toBeVisible({ timeout: 15_000 });

  // Left landing on PR next shows this Right kept Diff: wrapped to Issue, Left would leave the view.
  term.write(RIGHT);
  term.write(LEFT);
  await expectTerminal(term.getByText(PR_BODY)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(DIFF_LINE).cells).toEqual([]);

  term.write(LEFT);
  await expectTerminal(term.getByText(BODY)).toBeVisible({ timeout: 15_000 });
}, 60_000);
