/** Claude Code loads tf's mod and places its pane for the terminal's width. If this fails, Kevin has no pane to see tf in. */
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';

/** On a wide terminal Claude Code docks tf's pane on the right by itself. */
test('It docks the pane on the right in a wide terminal', { timeout: 2000 }, async ({ terminal }) => {
  const term = await startClaude(terminal, 160);
  const mod = await term.findMod();
  expect(mod.position.dock).toBe('right');
});

/** On a thin terminal the pane opens only when asked, here with Up from an empty prompt, and docks along the bottom. */
test('It docks the pane along the bottom in a thin terminal', { timeout: 2000 }, async ({ terminal }) => {
  const term = await startClaude(terminal, 100);
  // Up does nothing until the mod has loaded, so it is pressed again until the pane shows.
  const mod = await term.findMod({ onMiss: () => term.write('\x1b[A') });
  expect(mod.position.dock).toBe('bottom');
});
