/** A search field over the issue list, hidden until / opens it, that narrows the list as Kevin types (#1648). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { KEY, press, takeKeys } from '../../../utils/pane.ts';

/** Two issues, with the keys on the first. */
describe('Searching the issue list', () => {
  const claude = claudePerTest({
    world: storedWorld({
      ...openIssue(91, 'Open and in review'),
      ...openIssue(90, 'Open since last week', {
        createdAt: '2026-12-07T00:00:00Z',
      }),
    }),
  });
  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText('#90 Open since last week'), 30_000);
    await takeKeys(term, '#91 Open and in review');
  }, 60_000);

  /** Escape closes the field and brings the whole list back, so a search never hides issues for good. */
  test('/ opens a field that narrows the list to matching issues, and Escape shows the full list again', async () => {
    const { term } = claude();
    expect(term.getByText('Search').cells).toEqual([]);
    term.write('/');
    // The label draws before the field has the keys. The field's own hint says it does (#2398).
    await shown(term.getByText('⏎ go'));
    term.write('last week');
    await expect
      .poll(() => term.getByText('#91 Open and in review').cells, {
        interval: 10,
      })
      .toEqual([]);
    await shown(term.getByText('#90 Open since last week'));
    term.write(KEY.escape);
    await shown(term.getByText('#91 Open and in review'));
    await shown(term.getByText('#90 Open since last week'));
    expect(term.getByText('Search').cells).toEqual([]);
  });

  /** The field takes a moment to get the keys. An x typed in it, the first letter of a search, closed the issue the ring was on (#3396). */
  test('A letter typed right after / does not act on the ringed issue', async () => {
    const { github, term } = claude();
    await press(term, '/', 'x');
    await shown(term.getByText('⏎ go'));
    term.write(KEY.escape);
    await rung(term.getByText('#91 Open and in review'));
    term.write('j');
    await rung(term.getByText('#90 Open since last week'));
    // A close of #91 would have gone out before this one.
    term.write('x');
    const closed = async () =>
      (await github.requests())
        .filter(({ method }) => method === 'PATCH')
        .map(({ absoluteUrl }) => absoluteUrl.split('/').at(-1));
    await expect.poll(closed, { interval: 10, timeout: 400 }).toEqual(['90']);
  });
});
