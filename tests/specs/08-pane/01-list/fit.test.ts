/** How tall a pane under the chat is: enough for every issue, each on one row. */
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

const BOOT_MS = 30_000;
const LAST = 101;
const COUNT = 12;
const END = 'further down the pane than it belongs';

// Newest first, #112 to #101. #111's title is wider than the pane.
const numbers = Array.from({ length: COUNT }, (_, index) => LAST + index);
const issues = Object.assign(
  {},
  ...numbers.map(number =>
    openIssue(
      number,
      number === 111
        ? `Issue ${number} has a title long enough to wrap and push the next issue ${END}`
        : `Issue ${number}`,
      {
        createdAt: new Date(
          Date.UTC(2026, 10, 1) + number * 60_000,
        ).toISOString(),
      },
    ),
  ),
);

/** The terminal is too narrow for a pane beside the chat, so the pane takes rows from it. #111's title is too long. */
describe('A dozen issues in a pane under the chat', () => {
  const claude = claudePool({
    tests: 1,
    columns: 100,
    rows: 60,
    world: storedWorld(issues),
    started: async term => {
      await shown(term.getByText(/Claude Code v\d/), BOOT_MS);
      term.submit('/twilightfactory');
      await shown(term.getByText('#112 Issue 112'), BOOT_MS);
    },
  });

  /**
   * tf asks for a row per issue, or the last ones would be out of view. A title that wrapped would break the
   * table's columns and cost the next issue its row.
   */
  test('All show without scrolling, one row each, with a long title cut', async () => {
    const { term } = claude();
    const rowOf = (number: number) =>
      term.getByText(`#${number} Issue ${number}`).cells[0]?.row ?? Number.NaN;
    await shown(term.getByText(`#${LAST} Issue ${LAST}`));
    const top = rowOf(112);
    expect(numbers.map(rowOf)).toEqual(
      numbers.map(number => top + 112 - number),
    );
    expect(term.getByText(END).cells).toEqual([]);
  });
});
