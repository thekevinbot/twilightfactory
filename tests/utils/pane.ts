import { expect as expectTerminal } from 'curtaincall-cli';
import type { Terminal } from 'curtaincall-cli';

const ESC_BACK = 'Esc back';

// Selection is tested by what Enter does on it, not by how the ring is drawn.

// Enter on the ringed issue row opens issue `number`: the issue view replaces the list, headed by that number.
export const opens = async (term: Terminal, number: number) => {
  term.write('\r');
  await expectTerminal(term.getByText(ESC_BACK)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(new RegExp(`#${number} `, 'u'))).toBeVisible({ timeout: 15_000 });
};

// Escape leaves the issue view for the list. The ring lands where the engine keeps it, so re-ring a row with g or G.
export const backToList = async (term: Terminal) => {
  term.write('\x1b');
  await expectTerminal(term.getByText(ESC_BACK)).notToBeVisible({ timeout: 15_000 });
};

// The whole buffer as text, a line per row.
export const screenText = (term: Terminal) =>
  term
    .getBuffer()
    .map(row => row.join('').trimEnd())
    .join('\n');
