/** The list scrolls to keep the ring in view, so every issue stays reachable when it is taller than the pane (#1647). */
import type { Terminal } from 'curtaincall-cli';
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';

// Newest first: #160 at the top, #101 at the bottom. No terminal here has 60 rows.
const FIRST = 160;
const LAST = 101;
const label = (number: number) => `#${number} Issue number ${number}`;

const issues = Object.assign(
  {},
  ...Array.from({ length: FIRST - LAST + 1 }, (_, index) =>
    openIssue(LAST + index, `Issue number ${LAST + index}`, {
      body: `Body of issue ${LAST + index}`,
      createdAt: new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString(),
    }),
  ),
);

const drawn = (term: Terminal, number: number) =>
  term.getByText(label(number)).cells.length > 0;

// Moves the ring a row at a time, from `from` to the last row drawn before the list has to scroll.
const walkToEdge = async (
  term: Terminal,
  key: 'j' | 'k',
  from: number,
): Promise<number> => {
  const next = from + (key === 'j' ? -1 : 1);
  if (!drawn(term, next)) {
    return from;
  }
  term.write(key);
  await rung(term.getByText(label(next)), 10_000);
  return walkToEdge(term, key, next);
};

/** 60 issues in one pane, with the keys on the first. */
describe('A list taller than the pane', () => {
  const claude = claudePool({ tests: 3, world: storedWorld(issues) });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(label(FIRST)), 30_000);
    await takeKeys(term, label(FIRST));
  }, 60_000);

  /** G reaches the last row in one key, and Enter opens its issue. */
  test('Its last issue can be reached and opened', async () => {
    const { term } = claude();
    expect(drawn(term, LAST)).toBe(false);
    term.write('G');
    await rung(term.getByText(label(LAST)));
    term.write(KEY.enter);
    await shown(term.getByText(`Body of issue ${LAST}`));
  });

  /** The ring is on the last row drawn, walked there by the hook. */
  describe('with the ring on the last row it draws', () => {
    let ringed: number;
    beforeEach(async () => {
      ringed = await walkToEdge(claude().term, 'j', FIRST);
    }, 60_000);

    /** The first issue goes out of view and the second stays. */
    test('Moving down scrolls it one row', async () => {
      const { term } = claude();
      expect(ringed).toBeGreaterThan(LAST);
      term.write('j');
      await rung(term.getByText(label(ringed - 1)));
      expect(drawn(term, FIRST)).toBe(false);
      expect(drawn(term, FIRST - 1)).toBe(true);
    });
  });

  /** The list is scrolled to its end, and the ring walked back up to the first row drawn. */
  describe('scrolled to its end, with the ring on the first row it draws', () => {
    let ringed: number;
    beforeEach(async () => {
      const { term } = claude();
      term.write('G');
      await rung(term.getByText(label(LAST)));
      ringed = await walkToEdge(term, 'k', LAST);
    }, 60_000);

    /** The last issue goes out of view and the one before it stays. */
    test('Moving up scrolls it back one row', async () => {
      const { term } = claude();
      expect(ringed).toBeLessThan(FIRST);
      term.write('k');
      await rung(term.getByText(label(ringed + 1)));
      expect(drawn(term, LAST)).toBe(false);
      expect(drawn(term, LAST + 1)).toBe(true);
    });
  });
});
