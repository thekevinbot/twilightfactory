/**
 * The issue list as a table: an issue column, a PR column and a header row, with the ring moving between cells (#980).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { backToList, opens, screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const rowOf = (term: Term, text: string) => term.getByText(text).cells[0]?.row;
const colOf = (term: Term, text: string) => term.getByText(text).cells[0]?.col;

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });

const giveKeys = async (term: Term, first: RegExp) => {
  term.write('\x18');
  term.write('\t');
  await ringOn(term, first);
};

const FIRST = /#91 Open and in review/;
const PR_URL = 'https://github.com/thekevinscott/twilightfactory/pull/95';
const BODY = 'Last line of the body';
const RUN_MENU = 'trigger plain run';
// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests running \(plain\)(?= +review)/;

// The mod refreshes every 300 ms. The ring staying put draws nothing new to wait on, so wait out five refreshes.
const REFRESH = { TF_REFRESH_MS: '300' };
const ticked = () => modTicks(loopUnit('thekevinscott/twilightfactory'), 5);

// The claude-code/issue-table fixture: #91 with pull request #95, #90 with none, #89 with pull request #96. Only #91
// has its detail, so only its cells can show the ring by what Enter opens.
const startTable = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('claude-code/issue-table', log, 'gho_mod'), ...REFRESH }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#89 Open with a pull request')).toBeVisible({ timeout: 15_000 });
  await giveKeys(term, FIRST);
  return { term };
};

// The pr-pane/epics fixture: epic #120 with sub-issues #121, #122 and #123, then plain issue #90.
const startEpics = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/epics', log, 'gho_epics') }, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#120 Nest the pane (1/3)')).toBeVisible({ timeout: 15_000 });
  await giveKeys(term, /#120 Nest the pane/);
  return { term };
};

/** The PR column lines up at the right edge, so an issue with a pull request reads apart from one without (#980). */
test('A row with an open pull request ends in its number at the right, and one without has none', async ({ terminal }) => {
  const { term } = await startTable(terminal);
  // The pane's border closes each row.
  const marks = (row: number | undefined) =>
    rowText(term, row ?? -1)
      .replace(/│\s*$/, '')
      .trimEnd();
  expect(marks(rowOf(term, '#91 Open and in review'))).toMatch(/#91 Open and in review.* {10,}#95$/);
  expect(marks(rowOf(term, '#89 Open with a pull request'))).toMatch(/ {10,}#96$/);
  expect(marks(rowOf(term, '#90 Open since last week'))).not.toMatch(/#9[56]/);
}, 60_000);

/**
 * Each row has two targets, so Enter can open the issue or go straight to its PR tab (#980). Right then Enter opens the
 * PR tab; right, left then Enter opens the Issue tab, so left came back to the issue cell.
 */
test.skip("Left and right move the ring between a row's issue and pull request cells, and Enter on the PR cell opens the PR tab", async ({ terminal }) => {
  const { term } = await startTable(terminal);
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\x1b[D');
  await ringOn(term, FIRST);
  await opens(term, 91);
  await expectTerminal(term.getByText(BODY)).toBeVisible({ timeout: 15_000 });
  await backToList(term);
  term.write('g');
  await ringOn(term, FIRST);
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\r');
  await expectTerminal(term.getByText(PR_URL)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BODY).cells).toEqual([]);
}, 60_000);

/** From a PR cell, Up and Down jump to the next row that has a PR, so the ring never lands on an empty cell (#980). */
test('Up and down keep the column, and from a PR cell skip rows without one', async ({ terminal }) => {
  const { term } = await startTable(terminal);
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\x1b[B');
  await ringOn(term, '#96');
  term.write('\x1b[A');
  await ringOn(term, '#95');
  term.write('\x1b[D');
  await ringOn(term, FIRST);
  term.write('\x1b[B');
  await ringOn(term, /#90 Open since last week/);
}, 60_000);

/**
 * The status row has no PR cell, so the ring must not get stuck in the PR column above the list (#980). Enter there
 * opens the status's run menu, where on a PR cell it would open a PR tab.
 */
test.skip('Up past the top row rests on the status row, never on a PR cell', async ({ terminal }) => {
  const { term } = await startTable(terminal);
  term.write('\x1b[A');
  await ringOn(term, STATUS);
  for (let i = 0; i < 3; i += 1) {
    term.write('\x1b[A');
  }
  await ticked();
  term.write('\r');
  await expectTerminal(term.getByText(RUN_MENU)).toBeVisible({ timeout: 15_000 });
}, 60_000);

/**
 * The disclosure cell shows state only; e does the expanding, so the ring skips it (#980). e acts only on the epic's own
 * cell, so its expanding shows left kept the ring there.
 */
test.skip("An epic's row leads with its disclosure cell, which the ring never lands on, and e opens and closes the epic", async ({ terminal }) => {
  const { term } = await startEpics(terminal);
  expect(colOf(term, '▸')).toBeLessThan(colOf(term, '#120 Nest the pane') ?? 0);
  term.write('\x1b[D');
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('▾')).toBeVisible();
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).notToBeVisible();
  await expectTerminal(term.getByText('▸')).toBeVisible();
}, 60_000);

/**
 * The header labels the columns without being a stop for the ring, so the arrows still go from the first row to the
 * status row (#980). Enter after Up opens the status's run menu; on the header it would open nothing.
 */
test('A header row above the issue rows names the issue and PR columns, aligned to their cells, and the arrows skip it', async ({ terminal }) => {
  const { term } = await startTable(terminal);
  const first = rowOf(term, '#91 Open and in review') ?? 0;
  const header = rowText(term, first - 1);
  const prEnd = (term.getBuffer()[first] ?? []).lastIndexOf('#') + '#95'.length - 1;
  // #90's row, as curtaincall's getByText counts 🏷️'s variation selector on #91's as a column of its own (#1011).
  expect(header.indexOf('Issue')).toBe(colOf(term, '#90 Open since last week'));
  expect(header.lastIndexOf('PR') + 'PR'.length - 1).toBe(prEnd);
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\x1b[A');
  await ringOn(term, STATUS);
  term.write('\r');
  await expectTerminal(term.getByText(RUN_MENU)).toBeVisible({ timeout: 15_000 });
}, 60_000);
