/**
 * Epics in the pane: collapsed by default with their progress, opened with Right and Left, and drilled into with
 * Enter. Sub-issues nest under their epic so a big epic doesn't flood the list (#309).
 */
import { expect } from 'vitest';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test, type TerminalFactory } from 'curtaincall-cli/vitest';
import { startTf } from '../../../utils/tf.ts';

type Term = Awaited<ReturnType<typeof startTf>>['term'];

// tf pi's pane rule says 'Esc back' while it has the keys, so the issue view is known by its footer's scroll keys.
const VIEW = 'PgUp PgDn scroll';

// Enter on the ringed row opens issue `number`: its view replaces the list, headed by that number.
const opens = async (term: Term, number: number) => {
  term.keyEnter();
  await expectTerminal(term.getByText(VIEW)).toBeVisible();
  await expectTerminal(term.getByText(new RegExp(`#${number} `, 'u'))).toBeVisible();
};

const backToList = async (term: Term) => {
  term.keyEscape();
  await expectTerminal(term.getByText(VIEW)).notToBeVisible();
};

// The pr-pane/epics fixture: plain issue #90, and epic #120 with sub-issues #121 and #122 (open) and #123 (closed).
const EPIC_BODY = 'The epic body says what nesting is for.';

// Up rings the newest issue, the list's bottom row: epic #120.
const onEpic = async (terminal: TerminalFactory) => {
  const { term } = await startTf(terminal, { fixture: 'pr-pane/epics', env: { GH_TOKEN: 'gho_epics' }, cols: 120, rows: 40 });
  await expectTerminal(term.getByText(/#120\s+●.*Nest the pane\s+1\/3/)).toBeVisible();
  term.keyUp();
  return term;
};

// Enter opens the ringed row, so the epic's body shows the ring was on the epic.
const opensEpic = async (term: Term) => {
  term.keyEnter();
  await expectTerminal(term.getByText(EPIC_BODY)).toBeVisible();
};

const expanded = async (terminal: TerminalFactory) => {
  const term = await onEpic(terminal);
  term.keyRight();
  await expectTerminal(term.getByText(/#121\s+●\s+First child task/)).toBeVisible();
  return term;
};

/**
 * A collapsed epic shows its count of closed sub-issues, and its children stay off the top level so the list stays
 * short.
 */
test('An epic starts collapsed with its progress, and its sub-issues are not top-level rows', async ({ terminal }) => {
  const term = await onEpic(terminal);
  await expectTerminal(term.getByText(/#90\s+●\s+A plain issue/)).toBeVisible();
  await expectTerminal(term.getByText('#121')).notToBeVisible();
  await expectTerminal(term.getByText('#122')).notToBeVisible();
  await expectTerminal(term.getByText('#123')).notToBeVisible();
});

/** Expanded children sit one row below the epic and further right, and the ring stays on the epic, so Enter opens it. */
test('Right expands an epic to show its sub-issues indented under it', async ({ terminal }) => {
  const term = await expanded(terminal);
  await expectTerminal(term.getByText(/#122\s+●\s+Second child task/)).toBeVisible();
  await expectTerminal(term.getByText(/#123\s+✅\s+Finished child task/)).toBeVisible();
  const [epic] = term.getByText('#120').cells;
  const [child] = term.getByText('#121').cells;
  expect(child?.col).toBeGreaterThan(epic?.col ?? Number.POSITIVE_INFINITY);
  expect(child?.row).toBe((epic?.row ?? -2) + 1);
  await opensEpic(term);
});

/** Left undoes Right, with the ring left on the epic, so Enter opens it. */
test('Left collapses an expanded epic', async ({ terminal }) => {
  const term = await expanded(terminal);
  term.keyLeft();
  await expectTerminal(term.getByText('#121')).notToBeVisible();
  await opensEpic(term);
});

/**
 * Left from a child moves the ring to its epic without collapsing it, so the way back up is one key. Opening #122 first
 * shows the ring was on the child; closing its view keeps the ring there.
 */
test('Left on a sub-issue jumps to its epic', async ({ terminal }) => {
  const term = await expanded(terminal);
  term.keyDown();
  term.keyDown();
  await opens(term, 122);
  await backToList(term);
  term.keyLeft();
  await expectTerminal(term.getByText('#122')).toBeVisible();
  await opensEpic(term);
});

/** Enter and Right do different things: Enter opens the epic, and the tree is unchanged after Esc. */
test('Enter on a collapsed epic opens its drilldown and does not expand it', async ({ terminal }) => {
  const term = await onEpic(terminal);
  term.keyEnter();
  await expectTerminal(term.getByText('The epic body says what nesting is for.')).toBeVisible();
  term.keyEscape();
  await expectTerminal(term.getByText('The epic body says what nesting is for.')).notToBeVisible();
  await expectTerminal(term.getByText('#121')).notToBeVisible();
  await opensEpic(term);
});

/** Opening and closing the drilldown leaves an expanded epic expanded. */
test('Enter on an expanded epic opens its drilldown and does not collapse it', async ({ terminal }) => {
  const term = await expanded(terminal);
  term.keyEnter();
  await expectTerminal(term.getByText('The epic body says what nesting is for.')).toBeVisible();
  await backToList(term);
  await expectTerminal(term.getByText('#121')).toBeVisible();
  await opensEpic(term);
});

/** Enter on a child opens the child's own view, not its epic's. */
test('Enter on a sub-issue opens that issue', async ({ terminal }) => {
  const term = await expanded(terminal);
  term.keyDown();
  term.keyEnter();
  await expectTerminal(term.getByText('The first child body.')).toBeVisible();
});
