/** An epic in the pane's list folds its sub-issues away, and its closed ones once more under it (#570, #1834). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
  unrung,
} from '../../../utils/claude-pool.ts';
import { click, KEY, press, step, takeKeys } from '../../../utils/pane.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';

const EPIC = '#120 Nest the pane';
const PLAIN = '#90 A plain issue';

/** Epic #120 with #121 and #122 open and #123 closed, then plain issue #90. The ring starts on the epic. */
describe('An epic with open and closed sub-issues', () => {
  const claude = claudePool({
    tests: 7,
    world: storedWorld({
      ...openIssue(120, 'Nest the pane', { body: 'What the epic is for' }),
      ...openIssue(121, 'First child', { parent: 120 }),
      ...openIssue(122, 'Second child', { parent: 120 }),
      ...openIssue(123, 'Closed child', {
        parent: 120,
        state: 'closed',
        closedAt: '2026-12-14T00:00:00Z',
        stateReason: 'completed',
      }),
      ...openIssue(90, 'A plain issue', { createdAt: '2026-12-07T00:00:00Z' }),
    }),
  });
  const at = (text: string) => claude().term.getByText(text).cells[0];
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(EPIC), 30_000);
    await takeKeys(term, EPIC);
    await shown(term.getByText('e expand'));
  }, 60_000);

  /** Folded, an epic keeps a long list short; its count says how far along it is. e opens it and e folds it again (#1030). */
  test('It starts folded with its count of closed ones, and e opens and folds it', async () => {
    const { term } = claude();
    await shown(term.getByText(/▸ .*#120 Nest the pane \(1\/3\)/));
    expect(at('#121')).toBeUndefined();
    term.write('e');
    await shown(term.getByText('#122 Second child'));
    await shown(term.getByText(/▾ .*#120 Nest the pane/));
    await shown(term.getByText('e collapse'));
    term.write('e');
    await shown(term.getByText('e expand'));
    await shown(term.getByText(/▸ .*#120 Nest the pane/));
    expect(at('#121')).toBeUndefined();
  });

  /** Handed on to Claude Code, Left puts the session in the background and the pane goes with it (#947). */
  test('Left on the epic leaves the ring there', async () => {
    const { term } = claude();
    // Only a ring still on the epic, in a pane with the keys, opens it.
    await press(term, KEY.left, 'e');
    await shown(term.getByText('#121 First child'));
  });

  /** The epic is open and the ring on its first open sub-issue. */
  describe('with the ring on a sub-issue', () => {
    beforeEach(async () => {
      const { term } = claude();
      term.write('e');
      await shown(term.getByText('#121 First child'));
      await step(term, 'j', term.getByText('show 1 closed'));
      await step(term, 'j', term.getByText('#121 First child'));
    }, 60_000);

    /** As on the epic itself, Left goes no further than the pane (#947). */
    test('Left leaves the ring there', async () => {
      const { term } = claude();
      // Only a ring still on #121, in a pane with the keys, moves down to #122.
      await press(term, KEY.left, 'j');
      await rung(term.getByText('#122 Second child'));
    });
  });

  /** The order and the two-cell indent say what belongs to the epic (#570, #2163). */
  test('Its open sub-issues sit indented under it, below the row for its closed ones', async () => {
    claude().term.write('e');
    await shown(claude().term.getByText('#122 Second child'));
    const { row = Number.NaN, col = Number.NaN } = at(EPIC) ?? {};
    expect(at('show 1 closed')).toMatchObject({ row: row + 1 });
    expect(at('#121')).toMatchObject({ row: row + 2, col: col + 2 });
    expect(at('#122')).toMatchObject({ row: row + 3, col: col + 2 });
    expect(at(PLAIN)).toMatchObject({ row: row + 4, col });
    expect(at('#123')).toBeUndefined();
  });

  /** Folding the epic forgets the choice, so its closed sub-issues never stay in the way (#1834). */
  test('Enter on the row for its closed sub-issues shows them until the epic is folded', async () => {
    const { term } = claude();
    term.write('e');
    await shown(term.getByText('show 1 closed'));
    term.write('j');
    await rung(term.getByText('show 1 closed'));
    term.write(KEY.enter);
    await shown(term.getByText('#123 Closed child'));
    await shown(term.getByText('hide 1 closed'));
    term.write('k');
    await rung(term.getByText(EPIC));
    term.write('e');
    await shown(term.getByText('e expand'));
    term.write('e');
    await shown(term.getByText('show 1 closed'));
    expect(at('#123')).toBeUndefined();
  });

  /** The ring is on the plain issue below the epic. */
  describe('with the ring on a plain issue', () => {
    beforeEach(async () => {
      const { term } = claude();
      term.write('j');
      await rung(term.getByText(PLAIN));
    }, 60_000);

    /** e is for epics only: elsewhere the bar leaves it out and the key goes nowhere, not into the prompt (#1030). */
    test('the bar has no e, and pressing it does nothing', async () => {
      const { term } = claude();
      await expect.poll(() => at('e expand'), { interval: 10 }).toBeUndefined();
      // Only a pane that still has the keys after e moves its ring back to the epic.
      await press(term, 'e', 'k');
      await rung(term.getByText(EPIC));
      await unrung(term.getByText(PLAIN));
      expect(at('#121')).toBeUndefined();
    });
  });

  /** The bar is on screen long enough to take a click: Claude Code ignores them for 300 ms after it draws, which shows nowhere. */
  describe('once its bar takes clicks', () => {
    beforeEach(viewTakesInput, 60_000);

    /** The bar names what the keys do, and a click on a name does it too. Enter still opens the epic itself (#1030). */
    test('A click on e expand opens it, and Enter shows the epic', async () => {
      const { term } = claude();
      click(term, 'e expand');
      await shown(term.getByText('#121 First child'));
      term.write(KEY.enter);
      await shown(term.getByText('What the epic is for'));
    });
  });
});
