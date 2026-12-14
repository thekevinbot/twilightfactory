/** Claude Code loads tf's mod and places its pane for the terminal's width. If this fails, Kevin has no pane to see tf in. */
import type { Terminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';

// A pane's frame, found by its box lines rather than its text, which can change.
const dockedRight = (term: Terminal) => {
  const screen = term.getViewableBuffer();
  const width = screen[0]?.length ?? 0;
  const right = Array.from({ length: Math.floor(width / 2) }, (_, i) => width - 1 - i);
  return right.some(col => screen.filter(row => row[col] === '│').length > screen.length / 2);
};
const dockedBottom = (term: Terminal) => {
  const screen = term.getViewableBuffer();
  return screen.slice(Math.floor(screen.length / 2)).some(row => row.slice(0, 4).includes('╭') && row.filter(cell => cell === '─').length > row.length / 2);
};

/** On a wide terminal Claude Code docks tf's pane on the right by itself. */
test('It docks the pane on the right in a wide terminal', async ({ terminal }) => {
  const term = await startClaude(terminal, 160);
  await expect
    .poll(() => dockedRight(term), { timeout: 5000 })
    .toBe(true)
    .catch(() => expect(term.toSnapshot()).toBe('a pane docked on the right'));
});

/** On a thin terminal the pane opens only when asked, here with Up from an empty prompt, and docks along the bottom. */
test('It docks the pane along the bottom in a thin terminal', async ({ terminal }) => {
  const term = await startClaude(terminal, 100);
  // Up does nothing until the mod has loaded, so it is pressed again until the pane shows.
  const askedBottom = () => {
    if (dockedBottom(term)) {
      return true;
    }
    term.write('\x1b[A');
    return false;
  };
  await expect
    .poll(askedBottom, { timeout: 5000 })
    .toBe(true)
    .catch(() => expect(term.toSnapshot()).toBe('a pane docked along the bottom'));
});
