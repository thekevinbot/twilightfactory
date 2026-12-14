/**
 * Moving into and around the pane with the keyboard, and back out to the input box, so the pane never traps Kevin's
 * keys (#137).
 */
import { expect } from 'vitest';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test, type TerminalFactory } from 'curtaincall-cli/vitest';
import { startTf } from '../../../utils/tf.ts';

type Term = Awaited<ReturnType<typeof startTf>>['term'];

// The pane's bottom rule lists its keys only while it has focus, and it rings a row only then.
const HINT = '↑↓ move · Enter open · Esc back';

// The pane's rule says 'Esc back' too, so the issue view is known by its footer's scroll keys.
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

// The pr-pane/recent fixture lists #90, then #91, the newest, on the bottom row.
const pane = async (terminal: TerminalFactory) => {
  const { term } = await startTf(terminal, { fixture: 'pr-pane/recent', env: { GH_TOKEN: 'gho_pane' }, cols: 120, rows: 40 });
  await expectTerminal(term.getByText(/#90\s+●/)).toBeVisible();
  return term;
};

const focusPane = async (term: Term) => {
  term.keyUp();
  await expectTerminal(term.getByText(HINT)).toBeVisible();
};

/** With focus in the input box, the pane has no keys and rings no row, so it's clear where keys go. */
test('It highlights nothing until the pane has focus', async ({ terminal }) => {
  const term = await pane(terminal);
  expect(term.getByText(HINT).cells).toEqual([]);
});

/** The newest issue sits next to the input, so Up lands on it first: Enter opens #91. */
test('Up from an empty input box focuses the pane and highlights the newest open issue, on the bottom row', async ({ terminal }) => {
  const term = await pane(terminal);
  term.keyUp();
  await opens(term, 91);
});

/**
 * Up past #90 reaches the status row; see status-menu.test.ts. Here Up and Down step one issue at a time, and after each
 * step Enter opens the row it reached. Closing the view keeps the ring where it was.
 */
test('Up and down move the highlight', async ({ terminal }) => {
  const term = await pane(terminal);
  term.keyUp();
  await opens(term, 91);
  await backToList(term);
  term.keyUp();
  await opens(term, 90);
  await backToList(term);
  term.keyDown();
  await opens(term, 91);
  await backToList(term);
  term.keyUp();
  await opens(term, 90);
});

/** Esc takes the keys off the pane, and the next keys type into the input box. */
test('Esc gives focus back to the input box', async ({ terminal }) => {
  const term = await pane(terminal);
  await focusPane(term);
  term.keyEscape();
  await expectTerminal(term.getByText(HINT)).notToBeVisible();
  term.write('typed after escape');
  await expectTerminal(term.getByText('typed after escape')).toBeVisible();
});

/** With text in the box, Up stays with the editor, so the pane doesn't steal keys mid-message. */
test('Up with text in the input box stays in the input box', async ({ terminal }) => {
  const term = await pane(terminal);
  term.write('hello');
  await expectTerminal(term.getByText('hello')).toBeVisible();
  term.keyUp();
  term.write('X');
  await expectTerminal(term.getByText('Xhello')).toBeVisible();
  expect(term.getByText(HINT).cells).toEqual([]);
});

/** Down past the newest issue returns to the input box, the way Up came in. */
test('Down from the bottom row gives focus back to the input box', async ({ terminal }) => {
  const term = await pane(terminal);
  await focusPane(term);
  term.keyDown();
  await expectTerminal(term.getByText(HINT)).notToBeVisible();
  term.write('typed after down');
  await expectTerminal(term.getByText('typed after down')).toBeVisible();
});

/** Kevin can start typing without leaving the pane first, and no keys are lost. */
test('Typing while the pane has focus gives focus back to the input box and types there', async ({ terminal }) => {
  const term = await pane(terminal);
  await focusPane(term);
  term.write('typed from the pane');
  await expectTerminal(term.getByText('typed from the pane')).toBeVisible();
  expect(term.getByText(HINT).cells).toEqual([]);
});

/** The pane doesn't swallow the quit key. */
test('Ctrl-D while the pane has focus quits, as it does from an empty input box', async ({ terminal }) => {
  const term = await pane(terminal);
  await focusPane(term);
  term.keyCtrlD();
  await expectTerminal(term).toHaveExited();
});

/** The double Ctrl-C quit works the same with the pane focused. */
test('Ctrl-C twice while the pane has focus quits, as it does from the input box', async ({ terminal }) => {
  const term = await pane(terminal);
  await focusPane(term);
  term.keyCtrlC();
  term.keyCtrlC();
  await expectTerminal(term).toHaveExited();
});
