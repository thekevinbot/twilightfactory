/**
 * The full-window view of one issue, opened with Enter from the pane, so Kevin can read an issue without leaving tf
 * (#169).
 */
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

/** Issue #91 in the pr-pane/issue-view fixture has labels, a long markdown body and one comment. Up rings it, the newest. */
const openIssue = async (terminal: TerminalFactory) => {
  const { term } = await startTf(terminal, { fixture: 'pr-pane/issue-view', env: { GH_TOKEN: 'gho_issue' }, cols: 120, rows: 40 });
  await expectTerminal(term.getByText(/#90\s+●/)).toBeVisible();
  term.keyUp();
  term.keyEnter();
  await expectTerminal(term.getByText('What happens')).toBeVisible();
  return term;
};

/** The view shows the title, labels and body with markdown rendered, and covers the chat behind it. */
test('Enter on an issue shows it over the whole window', async ({ terminal }) => {
  const term = await openIssue(terminal);
  await expectTerminal(term.getByText(/#91\s+●\s+Open and in review/)).toBeVisible();
  await expectTerminal(term.getByText('bug, pane')).toBeVisible();
  await expectTerminal(term.getByText('bold words')).toBeVisible();
  await expectTerminal(term.getByText('**bold words**')).notToBeVisible();
  await expectTerminal(term.getByText('## What happens')).notToBeVisible();
  await expectTerminal(term.getByText('Open since last week')).notToBeVisible();
});

/** A body longer than the window scrolls with Page Down and Up, down to the comments and back to the top. */
test('The issue scrolls with the keyboard down to its comments', async ({ terminal }) => {
  const term = await openIssue(terminal);
  await expectTerminal(term.getByText('Last line of the body')).notToBeVisible();
  for (let i = 0; i < 4; i += 1) {
    term.write('\x1b[6~');
  }
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible();
  await expectTerminal(term.getByText('thekevinscott')).toBeVisible();
  await expectTerminal(term.getByText('Looks right to me')).toBeVisible();
  await expectTerminal(term.getByText('What happens')).notToBeVisible();
  for (let i = 0; i < 80; i += 1) {
    term.keyUp();
  }
  await expectTerminal(term.getByText('What happens')).toBeVisible();
});

/**
 * Leaving the view keeps Kevin's place in the list, so he can step to the next issue: Enter opens #91 again, and after
 * Up it opens #90.
 */
test('Esc goes back to the pane with the same row selected', async ({ terminal }) => {
  const term = await openIssue(terminal);
  await backToList(term);
  await opens(term, 91);
  await backToList(term);
  term.keyUp();
  await opens(term, 90);
});
