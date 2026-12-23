/** Clicks on the pane's issue list: one selects a row and opens nothing (#873), even while the prompt has the keys (#918). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePool,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude-pool.ts';
import { click, KEY, takeKeys } from '../../../utils/pane.ts';

const NEWEST = '#91 Newest issue';
const OLDER = '#90 Older issue';

/** Two issues, with the ring's first place on the newest. */
describe('A click on an issue row', () => {
  const claude = claudePool({
    tests: 2,
    world: storedWorld({
      ...openIssue(91, 'Newest issue'),
      ...openIssue(90, 'Older issue', {
        body: 'Body of the older one',
        createdAt: '2026-12-07T00:00:00Z',
      }),
    }),
  });
  beforeEach(async () => {
    await shown(claude().term.getByText(OLDER), 30_000);
    // Claude Code ignores clicks for 300 ms after a view mounts, which shows on no screen.
    await new Promise(resolve => {
      setTimeout(resolve, 400);
    });
  }, 60_000);

  /** The prompt has the keys when Claude Code starts, so the click must ring the row and not only hand the keys over. */
  test('It rings the row while the prompt has the keys, and opens nothing', async () => {
    const { term } = claude();
    click(term, OLDER);
    await rung(term.getByText(OLDER));
    // Up moves the ring only in a list that no opened issue has replaced.
    term.write(KEY.up);
    await rung(term.getByText(NEWEST));
    expect(term.getByText('Esc back').cells).toEqual([]);
  });

  /** Enter opening the clicked issue shows the click moved the selection and not just the ring (#969). */
  test('It moves the ring from another row, and Enter then opens the clicked issue', async () => {
    const { term } = claude();
    await takeKeys(term, NEWEST);
    click(term, OLDER);
    await rung(term.getByText(OLDER));
    expect(term.getByText('Esc back').cells).toEqual([]);
    term.write(KEY.enter);
    await shown(term.getByText('Body of the older one'));
    await shown(term.getByText('Esc back'));
  });
});
