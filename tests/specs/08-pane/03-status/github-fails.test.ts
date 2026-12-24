/**
 * GitHub failing every read, on the status row. tf then shows what it read last, which looks like a quiet repository, so
 * the row says the list is old and since when (#3396).
 */
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

const LINE = /⚠ can't read GitHub since \d\d:\d\d/;

/** GitHub takes the token no more, as when it was revoked. An issue was read before that. */
describe('GitHub refuses every read', () => {
  const claude = claudePool({
    tests: 1,
    gitHub: { revoked: true },
    world: storedWorld(openIssue(91, 'Newest issue')),
    // Two reads fail, seconds apart. What never showed is left for the test to say.
    started: term => shown(term.getByText(LINE), 40_000).catch(() => undefined),
  });

  /** GitHub's own words are under ERROR, where raw output belongs (#839), and the issues stay. */
  test('The row says since when, with the reason under ERROR', () => {
    const { term } = claude();
    for (const text of [LINE, 'ERROR', 'Bad credentials', /#91 /]) {
      expect(term.getByText(text).isVisible(), String(text)).toBe(true);
    }
  });
});
