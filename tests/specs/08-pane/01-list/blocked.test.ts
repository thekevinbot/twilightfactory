/** An issue that an open issue blocks sits under its blocker in the pane's list, as a sub-issue sits under its epic (#2170). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

const blocked = (number: number, ...blockers: number[]) =>
  openIssue(number, `title ${number}`, {
    blockedBy: blockers.length,
    blockers,
  });

/** Issues in every kind of block: by one issue, by several, in a chain, in a circle, and by one the list leaves out. */
describe('Blocked issues in the list', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld({
      ...blocked(152, 107),
      ...blocked(146, 106, 104),
      ...blocked(107),
      ...blocked(106),
      ...blocked(104),
      // A chain: #143 waits on #142, which waits on #141.
      ...blocked(143, 142),
      ...blocked(142, 141),
      ...blocked(141),
      // A circle: each waits on the other.
      ...blocked(132, 131),
      ...blocked(131, 132),
      // Its blocker is iceboxed, so the list has no row to put it under.
      ...blocked(122, 121),
      ...openIssue(121, 'title 121', { labels: ['icebox'] }),
    }),
  });
  beforeEach(
    () => shown(claude().term.getByText('#152 title 152'), 30_000),
    60_000,
  );

  /**
   * The lowest-numbered blocker holds the row, so it stays put between refreshes. A chain sits under its head, one level
   * deep. With no blocker to sit under, an issue keeps its own place.
   */
  test('Each sits under its lowest-numbered blocker, and stays where it was when it has none to sit under', () => {
    const { term } = claude();
    const numbers = [
      152, 146, 143, 142, 141, 132, 131, 122, 121, 107, 106, 104,
    ];
    const cells = numbers.flatMap(number => {
      const [cell] = term.getByText(`title ${number}`).cells;
      return cell ? [{ number, row: cell.row, col: cell.col }] : [];
    });
    const left = Math.min(...cells.map(({ col }) => col));
    const rows = cells
      .toSorted((a, b) => a.row - b.row)
      .map(({ number, col }) => `${' '.repeat(col - left)}#${number}`);
    expect(rows).toEqual([
      '#141',
      '  #143',
      '  #142',
      '#132',
      '#131',
      '#122',
      '#107',
      '  #152',
      '#106',
      '#104',
      '  #146',
    ]);
  });
});
