/**
 * The keys that move around the pane: Up from an empty prompt takes them and Escape gives them back (#573), and vim's
 * motions work as the arrows do (#709).
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
  unrung,
} from '../../../utils/claude-pool.ts';
import { KEY, press, takeKeys } from '../../../utils/pane.ts';
import { viewIsRead } from '../../../utils/claude-deaf.ts';

const NEWEST = '#91 Newest issue';

const issues = {
  ...openIssue(91, 'Newest issue', { body: 'Last line of the body' }),
  ...openIssue(90, 'Older issue', { createdAt: '2026-12-07T00:00:00Z' }),
};

// Epic #120 with #121 and #122 open and #123 closed, then plain issue #90.
const epic = {
  ...openIssue(120, 'Nest the pane'),
  ...openIssue(121, 'First child', { parent: 120 }),
  ...openIssue(122, 'Second child', { parent: 120 }),
  ...openIssue(123, 'Closed child', {
    parent: 120,
    state: 'closed',
    closedAt: '2026-12-14T00:00:00Z',
    stateReason: 'completed',
  }),
  ...openIssue(90, 'A plain issue', { createdAt: '2026-12-07T00:00:00Z' }),
};

/** Two plain issues, with the prompt holding the keys. */
describe('The prompt and the pane', () => {
  const claude = claudePool({ tests: 1, world: storedWorld(issues) });
  beforeEach(() => shown(claude().term.getByText(NEWEST), 30_000), 60_000);

  /** Up rings the newest open issue. After Escape typed text lands in the prompt, so the pane never traps the keys. */
  test('Up from an empty prompt gives the pane the keys on the newest open issue, and Escape hands them back', async () => {
    const { term } = claude();
    term.write(KEY.up);
    await rung(term.getByText(NEWEST));
    term.write(KEY.escape);
    await unrung(term.getByText(NEWEST));
    term.write('hello');
    await shown(term.getByText(/❯\shello/));
  });
});

/** The ring is on the second of two issues when a third is filed, whose row goes above both. */
describe('An issue filed while the pane has the keys', () => {
  const claude = claudePool({ tests: 1, world: storedWorld(issues) });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(NEWEST), 30_000);
    await takeKeys(term, NEWEST);
    term.write('j');
    await rung(term.getByText('#90 Older issue'));
  }, 60_000);

  /** Every row moves down one. A ring that kept its place on the screen would put the next key, such as x, on another issue (#3396). */
  test('The ring stays on its issue, and k goes to the row above it', async () => {
    const { seed, term } = claude();
    await seed(openIssue(92, 'Filed just now'));
    await shown(term.getByText('#92 Filed just now'));
    await rung(term.getByText('#90 Older issue'));
    term.write('k');
    await rung(term.getByText(NEWEST));
  });
});

/** An opened issue takes the list's place in the pane. */
describe('An issue opened from the list', () => {
  const claude = claudePool({ tests: 2, world: storedWorld(issues) });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(NEWEST), 30_000);
    await takeKeys(term, NEWEST);
    term.write(KEY.enter);
    await shown(term.getByText('Last line of the body'), 30_000);
    await viewIsRead();
  }, 60_000);

  /**
   * Escape goes back to the list (#593), and so does the left arrow, so Kevin can back out with arrows alone (#645). The
   * ring is on the issue he left and the pane keeps the keys, or his next one would be typed into the prompt (#3396).
   */
  test.each([
    ['Escape', KEY.escape],
    ['Left', KEY.left],
  ])('%s leaves it for the list', async (_name, key) => {
    const { term } = claude();
    expect(term.getByText('#90 Older issue').cells).toEqual([]);
    term.write(key);
    await shown(term.getByText('#90 Older issue'));
    expect(term.getByText('Last line of the body').cells).toEqual([]);
    await rung(term.getByText(NEWEST));
    term.write('j');
    await rung(term.getByText('#90 Older issue'));
  });
});

/** An expanded epic, whose first row under it opens its closed sub-issues (#1834). */
describe("Vim's keys and the arrows on an expanded epic", () => {
  const claude = claudePool({ tests: 2, world: storedWorld(epic) });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText('#120 Nest the pane'), 30_000);
    await takeKeys(term, '#120 Nest the pane');
    term.write('e');
    await shown(term.getByText('#121 First child'));
  }, 60_000);

  /** Each key moves the ring one row, over the row that shows closed sub-issues too. */
  test('j and k move the ring down and up a row, and G and g to the last row and the first', async () => {
    const { term } = claude();
    term.write('j');
    await rung(term.getByText('show 1 closed'));
    term.write('j');
    await rung(term.getByText('#121 First child'));
    term.write('k');
    await rung(term.getByText('show 1 closed'));
    term.write('G');
    await rung(term.getByText('#90 A plain issue'));
    term.write('g');
    await rung(term.getByText('#120 Nest the pane'));
  });

  /** A plain issue has nothing to fold, so left and right do nothing there and the pane keeps the keys (#928). */
  test('Left then right on a plain issue leaves the ring on it', async () => {
    const { term } = claude();
    term.write('G');
    await rung(term.getByText('#90 A plain issue'));
    // Only a ring still on #90, in a pane with the keys, moves up to #122.
    await press(term, KEY.left, KEY.right, 'k');
    await rung(term.getByText('#122 Second child'));
  });
});

/** With nothing open there is no row to ring, so the keys go to the status row above the list. */
describe('The keys with no open issues', () => {
  const claude = claudePool({ tests: 2 });
  const status = () => claude().term.getByText('passing');

  /** Before #1082 the keys stayed in the prompt. Enter on the status opens its run menu. */
  test('Up from an empty prompt rings the status, and Enter there opens its menu', async () => {
    const { term } = claude();
    term.write(KEY.up);
    await rung(status());
    term.write(KEY.enter);
    await shown(term.getByText('trigger plain run'));
  });

  /** Down once walked the status row left to right, as Right does (#1081). */
  test('Down on the status leaves the ring there, and Right moves it on', async () => {
    const { term } = claude();
    term.write(KEY.up);
    await rung(status());
    await press(term, KEY.down, KEY.right);
    await rung(term.getByText('review'));
    // Left goes back to the status only from the cell next to it, so Down did not move the ring too.
    term.write(KEY.left);
    await rung(status());
  });
});
