/** Claude Code loads tf's mod. If this fails, Kevin has no pane to see tf in. */
import type { Terminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';

// A docked pane's left edge: a column right of the middle with a divider down most of the screen.
const dockedRight = (term: Terminal) => {
  const screen = term.getViewableBuffer();
  const width = screen[0]?.length ?? 0;
  const right = Array.from({ length: Math.floor(width / 2) }, (_, i) => width - 1 - i);
  return right.some(col => screen.filter(row => row[col] === '│').length > screen.length / 2);
};

/** With the mod loaded, Claude Code docks tf's pane on the right of the screen. */
test('It docks the pane on the right in Claude Code', async ({ terminal }) => {
  const term = await startClaude(terminal);
  await expect
    .poll(() => dockedRight(term), { timeout: 5000 })
    .toBe(true)
    .catch(() => expect(term.toSnapshot()).toBe('a pane docked on the right'));
});
