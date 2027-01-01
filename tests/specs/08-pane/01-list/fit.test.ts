/** How tall a pane under the chat is: enough for every issue, each on one row, and for the rows of those that just closed. */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { claudePerTest, openIssue, shown } from '../../../utils/claude.ts';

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
  const claude = claudePerTest({
    columns: 100,
    rows: 60,
    world: storedWorld(issues),
    started: async term => {
      await shown(term.getByText(/Claude Code v\d/));
      term.submit('/twilightfactory');
      await shown(term.getByText('#112 Issue 112'));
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

const TWO = {
  ...openIssue(41, 'Gets fixed'),
  ...openIssue(40, 'Gets dropped'),
};

/** The same pane with only #41 and #40, whose rows hold for a minute once they close. */
describe('The last open issues in a pane under the chat', () => {
  const claude = claudePerTest({
    columns: 100,
    rows: 60,
    env: { TF_FADE_HOLD_MS: '60000' },
    world: storedWorld(TWO),
    started: async term => {
      await shown(term.getByText(/Claude Code v\d/));
      term.submit('/twilightfactory');
      await shown(term.getByText('#40 Gets dropped'));
    },
  });
  beforeEach(async () => {
    const { seed } = claude();
    const ended = { state: 'closed', closedAt: '2026-12-14T02:00:00Z' };
    await seed({
      ...openIssue(41, 'Gets fixed', { ...ended, stateReason: 'completed' }),
      ...openIssue(40, 'Gets dropped', {
        ...ended,
        stateReason: 'not_planned',
      }),
    });
  }, 60_000);

  /** No issue is open any more, but the pane keeps room for the rows that say how each ended until they fade (#914). */
  test('Both rows stay in view once they close', async () => {
    const { term } = claude();
    await shown(term.getByText(/✅ +● #41 Gets fixed/));
    await shown(term.getByText(/🚫 +● #40 Gets dropped/));
  });
});
