/**
 * The system tab shows in tables what `tf throughput` prints (#2826, #1646), read the same way, so the tab and the
 * command never disagree: what landed on main per day, the bugs filed and fixed (#3211) and the tokens tf's agents spent
 * (#3213).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ready } from '../../../utils/browser.ts';
import { merged } from '../../../utils/history.ts';
import { storedIssue } from '../../../utils/store.ts';
import { HOUR, rows, systemTab } from '../../../utils/system-tab.ts';
import { transcript, turn } from '../../../utils/transcripts.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const config = mkdtempSync(path.join(tmpdir(), 'tf-claude-'));
const tf = warmLoop(repo, { env: { TZ: 'UTC', CLAUDE_CONFIG_DIR: config } });
const day = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);

const filed = (number: number, labels: string[], createdAt: string) => ({
  [`issues/${number}.json`]: storedIssue(repo, number, { labels, createdAt }),
});

/**
 * Yesterday bug #5 and tf's own issue #6 for a failing main were filed. The fix for #5 landed, and 90 minutes later a
 * branch of no issue. The agents of issue #5 and pull request #9 spent one turn each.
 */
describe("The system tab's tables", () => {
  let page: Page;
  let stop: () => void;
  beforeEach(async () => {
    const { cwd, env, seed } = tf();
    merged(cwd, 'issue-5', 7, `${day}T10:00:00Z`, 10);
    merged(cwd, 'agent-tests-speed', 8, `${day}T11:30:00Z`, 4);
    const [five, nine] = [`${day}T09:00:00Z`, `${day}T11:00:00Z`];
    transcript(config, cwd, 'issue #5', five, [turn('m1', five)]);
    transcript(config, cwd, 'pr #9', nine, [turn('m2', nine)]);
    await seed({
      ...filed(5, ['bug'], `${day}T08:00:00Z`),
      ...filed(6, ['red'], `${day}T09:00:00Z`),
    });
    ({ page, stop } = await systemTab(cwd, env));
    await ready(
      page,
      page.locator(`#system .throughput tr[data-day="${day}"]`),
    );
  }, 60_000);
  afterEach(() => stop());

  /** The wait is from a pull request's last push to its landing (#3217). These two merged as they were pushed. */
  test('show merges, issues, lines, the gap between merges and the wait per day', async () => {
    expect(await rows(page, '.throughput', 'day')).toEqual([
      [
        day,
        ['merges', '2'],
        ['issues', '1'],
        ['lines', '14'],
        ['gap', '1h30m'],
        ['wait', '0m'],
      ],
    ]);
  });

  /** Main's card on the trains tab shows only main's state, so none of these numbers are there (#2866). */
  test("are not on the trains tab's card for main", async () => {
    await page.locator('nav[aria-label="tabs"] a[data-tab="trains"]').click();
    await page.locator('section.main').waitFor();
    expect(await page.locator('section.main .throughput').count()).toBe(0);
  });

  /** A failing main is tf's own to file, so it counts apart from the bugs (#3211). */
  test('show the bugs and the failing-main issues filed and fixed per day', async () => {
    expect(await rows(page, '.bugs', 'day')).toEqual([
      [
        day,
        ['bugs-filed', '1'],
        ['bugs-fixed', '1'],
        ['red-filed', '1'],
        ['red-fixed', '0'],
      ],
    ]);
  });

  /** The day adds up both agents, and each agent has its own row (#3213). */
  test('show the tokens agents spent per day and per issue or pull request', async () => {
    const cells = async (key: string) =>
      (await rows(page, '.tokens', key)).map(row =>
        row.map(cell => (Array.isArray(cell) ? cell[1] : cell)),
      );
    expect(await cells('day')).toEqual([[day, '2', '20', '200', '2000']]);
    expect(await cells('agent')).toEqual([
      ['issue #5', '1', '10', '100', '1000'],
      ['pr #9', '1', '10', '100', '1000'],
    ]);
  });
});
