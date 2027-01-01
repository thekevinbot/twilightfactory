/** A search field over the issue list, hidden until / opens it, that narrows the list as Kevin types (#1648). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  gone,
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
    await shown(term.getByText('#90 Open since last week'));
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

  /**
   * The field takes a moment to get the keys. Until then x, a and j acted on the ringed issue, and any other letter went to
   * the prompt and took the keys there with it, so the search never got them (#3396).
   */
  test('What is typed right after / all lands in the field', async () => {
    const { term } = claude();
    await press(term, '/', 'x', 'a', ' ', '/', 'l');
    await shown(term.getByText('xa /l  ⏎ go'));
  });

  /** A / opens the field only from the list. Taken in the field too, it would be lost from titles such as `a/b` (#1648). */
  test('A / typed in the field is text', async () => {
    const { term } = claude();
    term.write('/');
    await shown(term.getByText('⏎ go'));
    await press(term, 'a', '/', 'b');
    await shown(term.getByText('a/b  ⏎ go'));
  });
});

/** More issues than a few quick presses of Down pass, with the field open over them. */
describe('Closing the search field', () => {
  const claude = claudePerTest({
    world: storedWorld({
      ...openIssue(97, 'First'),
      ...openIssue(96, 'Second'),
      ...openIssue(95, 'Third'),
      ...openIssue(94, 'Fourth'),
      ...openIssue(93, 'Fifth'),
      ...openIssue(92, 'Sixth'),
      ...openIssue(91, 'Seventh'),
    }),
  });
  beforeEach(async () => {
    const { term } = claude();
    await takeKeys(term, '#97 First');
    term.write('/');
    await shown(term.getByText('⏎ go'));
  }, 60_000);

  /** tf put the ring back on the first issue a moment after the field closed, also when Kevin had moved on by then. */
  test('The arrows pressed right after Escape count', async () => {
    const { term } = claude();
    term.write(KEY.escape);
    await gone(term, 'Search');
    const { down } = KEY;
    await press(term, down, down, down, down, down);
    await rung(term.getByText('#92 Sixth'));
  });
});
