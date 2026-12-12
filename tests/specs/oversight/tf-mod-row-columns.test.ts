/**
 * Every row of the pane lines up its emoji, dot and text in fixed columns, so the list reads as a table (#961).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const column = (term: ReturnType<typeof startClaude>, text: string | RegExp) => term.getByText(text).cells[0]?.col;

// The spinner holds its first frame, so the robot's row reads the same on every draw.
const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'), TF_SPIN_FRAME: '0' };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#90 Open since last week/)).toBeVisible({ timeout: 15_000 });
  return term;
};

/** An unclaimed issue leaves its emoji blank and shows an empty dot, yet its dot and text still sit under the status row's. */
test('Each row draws its emoji, then a dot, then its text, each in a column of its own', async ({ terminal }) => {
  const term = await start(terminal);
  await expectTerminal(term.getByText(/🟢 +● +tests running/)).toBeVisible({ timeout: 15_000 });
  // An unclaimed issue leaves its emoji blank and shows an empty dot.
  await expectTerminal(term.getByText(/◯ #90 Open since last week/)).toBeVisible();
  expect(column(term, /◯ #90/)).toBe(column(term, /● +tests running/));
  expect(column(term, '#90 Open since last week')).toBe(column(term, 'tests running'));
}, 60_000);

/**
 * Starting an agent with `a` on #91, the first row, turns its dot into a spinner beside a robot. The spinner is held to
 * its first frame, and the title must not shift.
 */
test('The dot spins on a row whose agent is at work', async ({ terminal }) => {
  const term = await start(terminal);
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/🤖 +◐ #91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  expect(column(term, '#91 Open and in review')).toBe(column(term, '#90 Open since last week'));
}, 60_000);
