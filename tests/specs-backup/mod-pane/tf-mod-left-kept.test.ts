/**
 * The mod keeps the left arrow from Claude Code across the pane. Passed on to Claude Code, left backgrounds the session and
 * the pane goes with it (#947).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { repo } from '../../utils-scheduled-to-be-deleted/review-repos.ts';
import { backToList, opens } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// Whether x on issue `number`'s row sent GitHub its close: x acts on the ringed row only.
const closed = (log: string, number: number) =>
  requestLog(log).some(({ method, url, body }) => method === 'PATCH' && url.endsWith(`/issues/${number}`) && body.includes('"closed"'));

// Passed on to Claude Code, left backgrounds the session and the pane goes with it (#947). Keys land in order, so the
// next key's effect on the pane shows Left was handled.
const LEFT = '\x1b[D';

/**
 * The pr-pane/epics fixture: epic #120 with sub-issues #121 and #122, then plain issue #90. Left keeps the ring on the
 * epic, where e expands it (#1030); the row that toggles closed sub-issues sits first under the epic and #123 stays hidden
 * (#1834). Enter opens #121 only if Left kept the ring there, and x closes #122 only if Left kept it on #90 and Up then
 * moved it a row.
 */
test.skip('Left keeps the pane on an epic, a sub-issue and a plain issue row', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  // Left keeps the ring on the epic, where e expands it (#1030).
  term.write(LEFT);
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  // The row that toggles closed sub-issues sits first under the epic, and #123 stays hidden (#1834). The bar goes on
  // that row and comes back on #121's.
  const toFirstChild = async () => {
    term.write('\x1b[B');
    await expectTerminal(term.getByText('x close')).notToBeVisible();
    term.write('\x1b[B');
    await expectTerminal(term.getByText('x close')).toBeVisible();
  };
  await toFirstChild();
  term.write(LEFT);
  await opens(term, 121);
  await backToList(term);
  term.write('g');
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  await toFirstChild();
  term.write('\x1b[B');
  await expectTerminal(term.getByText('#122 Second child task')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[B');
  await expectTerminal(term.getByText('#90 A plain issue')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write(LEFT);
  term.write('\x1b[A');
  await expectTerminal(term.getByText('#122 Second child task')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('x');
  await expect.poll(() => closed(log, 122), { timeout: 15_000 }).toBe(true);
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible();
}, 60_000);

/**
 * Issue #91 in the claude-code/issue-tabs fixture has pull request #95 open on its branch. Left here means back, and the
 * pane must survive it.
 */
test('Left in the issue view goes back to the list and keeps the pane', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-tabs', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible({ timeout: 15_000 });
  term.write(LEFT);
  await expectTerminal(term.getByText('Last line of the body')).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#91 Open and in review')).toBeVisible();
}, 60_000);

/**
 * The review button on the status row opens a local review server; left there must not close the pane or the server's URL.
 * Up from #91 and right reach review, and Enter there opens it.
 */
test('Left in the review keeps the review shown', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, (await repo()).dir, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  // Up leaves #91 for the status row, which has no command bar; Enter on review is the only one that opens the review.
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).notToBeVisible({ timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText(/http:\/\/localhost:\d+\//)).toBeVisible({ timeout: 15_000 });
  // Enter on back, where the review puts the ring, closes it back to the status row only if Left kept both.
  term.write(LEFT);
  term.write('\r');
  await expectTerminal(term.getByText(/http:\/\/localhost:\d+\//)).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
}, 60_000);
