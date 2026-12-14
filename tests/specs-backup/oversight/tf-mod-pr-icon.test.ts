/**
 * How an issue row marks an open pull request: a 🏷️ icon and a dimmed dot, with the title still aligned (#1011).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const colOf = (term: Term, text: string) => term.getByText(text).cells[0]?.col;

// The colour an unclaimed issue's dot is drawn in, read from the spec terminal with COLORTERM=truecolor.
const DIMMED = '999999';

/**
 * 🏷️ is U+1F3F7 and a variation selector, which terminals draw one cell wide where Claude Code counts two (#697, #1011).
 * The title must still start in the same column as the other rows.
 */
test('It shows 🏷️ on an issue with an open pull request, its title in the column of the other rows', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('tf-mod/issue-states', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/🏷️? +● #91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#90 Open since last week')).toBeVisible();
  await expect.poll(() => colOf(term, '#91 Open and in review')).toBe(colOf(term, '#90 Open since last week'));
}, 60_000);

/** Its dot takes the unclaimed issue's dim and colour; only the character differs. */
test('It dims the dot of an issue with an open pull request as it dims an unclaimed one', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('tf-mod/issue-states', log, 'gho_mod'), COLORTERM: 'truecolor' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/◯ #90 Open since last week/)).toBeVisible();
  const unclaimed = term.getByText(/◯(?= #90 Open since last week)/);
  const withPullRequest = term.getByText(/●(?= #91 Open and in review)/);
  await expectTerminal(unclaimed).toHaveFgColor(DIMMED);
  await expectTerminal(unclaimed).toHaveStyle({ dim: false });
  await expectTerminal(withPullRequest).toHaveFgColor(DIMMED);
  await expectTerminal(withPullRequest).toHaveStyle({ dim: false });
}, 60_000);
