/**
 * The status text keeps its column when the terminal draws the status emoji narrower than Claude Code expects (#719).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const ringOn = (term: ReturnType<typeof startClaude>, text: string | RegExp) =>
  expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout: 15_000 });

const column = (term: ReturnType<typeof startClaude>, text: string) => term.getByText(text).cells[0]?.col;

// The whole text of the row a match sits on.
const rowOf = (term: ReturnType<typeof startClaude>, text: RegExp) => rowText(term, term.getByText(text).cells[0]?.row ?? 0);

/**
 * Some terminals draw 🟢 one column wide where Claude Code counts two. Unicode 6's table stands in for one. The focus
 * ring's redraws then land a column off and leave stray characters (#719).
 */
test.skip('It keeps the status text in its column when the terminal draws the status emoji narrow', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod') }, { cols: 160 });
  // biome-ignore lint/nursery/noDanglingUnderscore: curtaincall sets the width table on its private emulator only.
  (term as unknown as { _screen: { unicode: { activeVersion: string } } })._screen.unicode.activeVersion = '6';
  await expectTerminal(term.getByText(/tests running/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  term.write('\x1b[A');
  await ringOn(term, /tests running \(plain\)(?= +review)/);
  expect(column(term, 'tests running')).toBe(column(term, '#90 Open'));
  term.write('\x1b[C');
  await ringOn(term, /review(?= +release)/);
  expect(rowOf(term, /tests running/)).toMatch(/tests running \(plain\) +review\b/);
  expect(column(term, 'tests running')).toBe(column(term, '#90 Open'));
}, 60_000);
