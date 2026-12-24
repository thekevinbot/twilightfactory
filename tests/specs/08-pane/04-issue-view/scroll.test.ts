/** An issue longer than the pane can be read to its end from the keyboard, as Kevin often has no mouse (#939). */
import type { Terminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';
import {
  claudePool,
  gone,
  openIssue,
  shown,
} from '../../../utils/claude-pool.ts';
import { KEY, press, takeKeys } from '../../../utils/pane.ts';

const ROW = '#91 Draw markdown';
const END = 'The end of the issue';
const TABS = 'Esc back';

// Eleven lines with a blank one after each: the pane has room for ten, so the end is a few rows below it.
const body = `${'A line of the issue\n\n'.repeat(11)}${END}`;

const scroll = (term: Terminal, key: string) =>
  press(term, key, key, key, key, key);

/** #91 is open in the pane, with its last line below the pane's edge. */
describe('An issue longer than the pane', () => {
  const claude = claudePool({
    tests: 2,
    world: storedWorld(openIssue(91, 'Draw markdown', { body })),
  });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(ROW), 30_000);
    await takeKeys(term, ROW);
    term.write(KEY.enter);
    await shown(term.getByText('A line of the issue'), 30_000);
    await viewTakesInput();
  }, 60_000);

  /** Each press moves it a row. */
  test('Down scrolls to its end', async () => {
    const { term } = claude();
    expect(term.getByText(END).cells).toEqual([]);
    await scroll(term, KEY.down);
    await shown(term.getByText(END));
  });

  /** The tabs scrolled off with the top of the issue. */
  describe('scrolled to its end', () => {
    beforeEach(async () => {
      const { term } = claude();
      await scroll(term, KEY.down);
      await shown(term.getByText(END), 30_000);
      await gone(term, TABS);
    }, 60_000);

    /** Without a way back up, Kevin would have to leave the issue to reach its other tabs. */
    test('Up scrolls back to its tabs', async () => {
      const { term } = claude();
      await scroll(term, KEY.up);
      await shown(term.getByText(TABS));
    });
  });
});
