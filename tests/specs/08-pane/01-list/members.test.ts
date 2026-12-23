/** Which issues the pane's list holds (#1158). */
import { describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import { claudePool, openIssue, shown } from '../../../utils/claude-pool.ts';

/** #90 is open. #91 is iceboxed, which parks it, and #89 closed days ago. */
describe('Open, iceboxed and closed issues', () => {
  const claude = claudePool({
    tests: 1,
    world: storedWorld({
      ...openIssue(91, 'Parked', { labels: ['icebox'] }),
      ...openIssue(90, 'Open'),
      ...openIssue(89, 'Done', {
        state: 'closed',
        closedAt: '2026-12-14T00:00:00Z',
        stateReason: 'completed',
      }),
    }),
    started: term => shown(term.getByText('#90 Open'), 30_000),
  });

  /** The list is what tf may work on next, so an issue parked on purpose or already closed would only be in the way (#1158). */
  test('Only the open one is listed', () => {
    const { term } = claude();
    expect(term.getByText('#90 Open').isVisible()).toBe(true);
    for (const left of ['#91', '#89']) {
      expect(term.getByText(left).cells, left).toEqual([]);
    }
  });
});
