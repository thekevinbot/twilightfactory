/** The menu under main's state, which starts a test run on main from the pane (#588). */
import { beforeEach, describe, expect, test } from 'vitest';
import { storedWorld } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  rung,
  shown,
} from '../../../utils/claude.ts';
import { click, KEY, press, takeKeys } from '../../../utils/pane.ts';
import { viewTakesInput } from '../../../utils/claude-deaf.ts';

const NEWEST = '#91 Newest issue';
const RUN = 'trigger plain run';
const LAST = '#88 Issue 88';

/** Four issues, so the menu opens over some rows and leaves the last in sight. Nothing is running on main. */
describe("The status row's menu", () => {
  const claude = claudePerTest({
    world: storedWorld({
      ...openIssue(91, 'Newest issue'),
      ...openIssue(90, 'Issue 90', { createdAt: '2026-12-07T00:00:00Z' }),
      ...openIssue(89, 'Issue 89', { createdAt: '2026-12-06T00:00:00Z' }),
      ...openIssue(88, 'Issue 88', { createdAt: '2026-12-05T00:00:00Z' }),
    }),
  });
  const dispatches = async () =>
    (await claude().github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith('/dispatches'),
      )
      .map(({ absoluteUrl, body }) => [
        absoluteUrl.split('/').at(-2),
        JSON.parse(body),
      ]);
  beforeEach(async () => {
    await shown(claude().term.getByText(LAST));
    await viewTakesInput();
  }, 60_000);

  /** Kevin can type Up and Enter in one go (#2782). The list must not jump under his eyes as the menu opens (#950). */
  test('Enter right behind the Up that rings the status opens it over the list, with the ring on its first item', async () => {
    const { term } = claude();
    await takeKeys(term, NEWEST);
    const rowOf = (text: string) => term.getByText(text).cells[0]?.row;
    const before = rowOf(LAST);
    await press(term, KEY.up, KEY.enter);
    await rung(term.getByText(RUN));
    expect(rowOf(LAST)).toBe(before);
    expect(rowOf(RUN)).toBeLessThan(before ?? 0);
    // The one kind of run there is (#957).
    expect(term.getByText('measured run').cells).toEqual([]);
  });

  /** The prompt has the keys when Claude Code starts, so the click must hand them to the menu (#918, #951). */
  test('A click on the status opens it while the prompt has the keys, with the ring on its first item', async () => {
    const { term } = claude();
    click(term, /passing(?= +review)/);
    await rung(term.getByText(RUN));
  });

  /** Opened from the status before each test, so its second goes to what the menu does. */
  describe('Once it is open', () => {
    beforeEach(async () => {
      const { term } = claude();
      await takeKeys(term, NEWEST);
      await press(term, KEY.up, KEY.enter);
      await rung(term.getByText(RUN));
    }, 60_000);

    /** It says so in the chat, since a new run takes a while to show as running. */
    test("Picking the run starts main's tests and says so", async () => {
      const { term } = claude();
      term.write(KEY.enter);
      await shown(term.getByText('tf: started a plain run on main'));
      expect(await dispatches()).toEqual([
        ['tests.yml', { ref: 'main', inputs: { kind: 'plain' } }],
      ]);
    });

    /** A safe way out: the ring goes back to where the menu was opened from (#952). */
    test('Escape closes it, starts nothing and rings the status again', async () => {
      const { term } = claude();
      term.write(KEY.escape);
      await rung(term.getByText(/passing(?= +review)/));
      await expect
        .poll(() => term.getByText(RUN).cells, { interval: 10 })
        .toEqual([]);
      expect(await dispatches()).toEqual([]);
    });

    /** The list is right under the menu, and Enter on one of its issues would open that instead (#954). */
    test('Down goes no further than its last item', async () => {
      await press(claude().term, KEY.down, KEY.down, KEY.enter);
      await expect.poll(dispatches, { interval: 10 }).toHaveLength(1);
    });
  });
});
