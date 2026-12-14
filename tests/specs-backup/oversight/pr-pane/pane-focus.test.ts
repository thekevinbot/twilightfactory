/**
 * The pane's bottom rule shows when the pane has focus, with the keys it takes and a new colour, so Kevin knows where
 * his keys go (#236).
 */
import { expect } from 'vitest';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test, type TerminalFactory } from 'curtaincall-cli/vitest';
import { startTf } from '../../../utils/tf.ts';

type Term = Awaited<ReturnType<typeof startTf>>['term'];

const HINT = '↑↓ move · Enter open · Esc back';

// In the pr-pane/recent fixture #91 is the newest open issue, on the row just above the pane's bottom rule.
const pane = async (terminal: TerminalFactory) => {
  const { term } = await startTf(terminal, { fixture: 'pr-pane/recent', env: { GH_TOKEN: 'gho_pane' }, cols: 120, rows: 40 });
  await expectTerminal(term.getByText(/#91\s+●/)).toBeVisible();
  return term;
};

const ruleRow = (term: Term) => (term.getByText(/#91\s+●/).cells[0]?.row ?? -1) + 1;
const ruleLine = (term: Term) => term.getViewableBuffer()[ruleRow(term)].join('');

/** The hint is only there while the pane has focus. Without focus the rule is a plain line. */
test('The bottom rule shows the keys while the pane has focus, and drops them when it gives focus back', async ({ terminal }) => {
  const term = await pane(terminal);
  expect(ruleLine(term)).toMatch(/^─+$/);
  term.keyUp();
  await expect.poll(() => ruleLine(term)).toContain(HINT);
  expect(ruleLine(term)).toMatch(/^─/);
  term.keyEscape();
  await expect.poll(() => ruleLine(term)).toMatch(/^─+$/);
});

/** The colour change is a second sign of focus, and it reverts when Down hands focus back. */
test.skip('The bottom rule changes color while the pane has focus, and changes back when it gives focus back', async ({ terminal }) => {
  const term = await pane(terminal);
  await expectTerminal(term.getByText(/─{20,}/)).toHaveStyle({ dim: true });
  term.keyUp();
  await expectTerminal(term.getByText(HINT)).toHaveFgColor('magenta');
  term.keyDown();
  await expectTerminal(term.getByText(/─{20,}/)).toHaveStyle({ dim: true });
});
