/**
 * The system tab charts what landed on main and the issues filed, each event at its own minute, and the charts zoom: a
 * bar per minute zoomed in, summed into hours, days and weeks zoomed out, in the machine's local time (#3214). Kevin
 * wanted graphs closer to real time than a bar per day. Each chart is drawn on a canvas by a chart library (#3259), and
 * the canvas names the bars that hold something, so a reader without the picture gets the same numbers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ready } from '../../../utils/browser.ts';
import { merged } from '../../../utils/history.ts';
import { storedIssue } from '../../../utils/store.ts';
import {
  chart,
  HOUR,
  local,
  systemTab,
  thisHour,
} from '../../../utils/system-tab.ts';
import { sharedLoop, warmLoop } from '../../../utils/warm-loop.ts';
import { whenDone } from '../../../utils/when-done.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const MINUTE = 60_000;
const last = thisHour() - HOUR;
const first = last + 30 * MINUTE;
const second = first + MINUTE;
const weekBefore = first - 7 * 24 * HOUR;
// Minutes from each of that week's issues opening to its merge, out of order. Their median is 70.
const LEADS = [201, 10, 100, 40];
const iso = (at: number) => new Date(at).toISOString();

// The local midnight a time's bar starts on: its own day's, or its week's Monday.
const dayOf = (at: number, back = 0) => {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - back);
  return local(day.getTime());
};
const weekOf = (at: number) => dayOf(at, (new Date(at).getDay() + 6) % 7);

const filed = (
  number: number,
  at: number,
  author: string,
  labels: string[],
) => ({
  [`issues/${number}.json`]: storedIssue(repo, number, {
    author,
    labels,
    createdAt: iso(at),
  }),
});

let page: Page;
const open = async ({
  cwd,
  env,
}: {
  cwd: string;
  env: Record<string, string>;
}) => {
  const tab = await systemTab(cwd, env);
  ({ page } = tab);
  whenDone(tab.stop);
  await ready(page, page.locator('#system button[data-zoom="minute"]'));
};

const zoom = (bucket: string) =>
  page.locator(`#system button[data-zoom="${bucket}"]`).click();

// What a chart says it holds, to be polled until its redraw.
const says = (figure: string) => () => chart(page, figure);
const SOON = { interval: 20 };

// Resolves once each of the five metrics' canvases has something on it, looked at in the page on each of its frames.
const drawn = () =>
  page.waitForFunction(
    () => {
      const canvases = [
        ...document.querySelectorAll<HTMLCanvasElement>(
          '#system figure[data-metric] canvas',
        ),
      ];
      const hasInk = (canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const ink = canvas.getContext('2d')?.getImageData(0, 0, width, height);
        return ink?.data.some(value => value !== 0) ?? false;
      };
      return canvases.length === 5 && canvases.every(hasInk);
    },
    undefined,
    { timeout: timeLeft() },
  );

/**
 * In the last local hour the pull request of issue #5, opened four hours earlier, and one of no issue landed a minute apart.
 * A week before, four pull requests landed.
 */
describe('The charts of what landed', () => {
  const tf = sharedLoop(repo, async ({ cwd, seed }) => {
    const older = LEADS.map((lead, index) => {
      const number = 20 + index;
      merged(cwd, `issue-${number}`, 30 + index, iso(weekBefore));
      return filed(number, weekBefore - lead * MINUTE, 'octocat', []);
    });
    merged(cwd, 'issue-5', 7, iso(first), 10);
    merged(cwd, 'agent-tests-speed', 8, iso(second), 4);
    await seed(
      Object.assign(filed(5, first - 4 * HOUR, 'octocat', []), ...older),
    );
  });
  beforeAll(() => open(tf()), 60_000);

  /** Merges and lines each have a bar at both minutes. */
  test('hold a bar per minute zoomed in', async () => {
    await zoom('minute');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per minute: ${local(first)} 1, ${local(second)} 1`);
    await expect
      .poll(says('data-metric="lines"'), SOON)
      .toBe(`lines per minute: ${local(first)} 10, ${local(second)} 4`);
  });

  /** Both merges fall in one bar, which starts at their local hour. */
  test('sum them into one bar per hour zoomed out', async () => {
    await zoom('hour');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per hour: ${local(last)} 2`);
    await expect
      .poll(says('data-metric="lines"'), SOON)
      .toBe(`lines per hour: ${local(last)} 14`);
  });

  /** A day's bar starts at its local midnight, and reaches back four weeks (#3206). */
  test('sum them into one bar per day', async () => {
    await zoom('day');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per day: ${dayOf(weekBefore)} 4, ${dayOf(first)} 2`);
    await drawn();
  });

  /** A week starts on Monday (#3206). */
  test('sum them into one bar per week', async () => {
    await zoom('week');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per week: ${weekOf(weekBefore)} 4, ${weekOf(first)} 2`);
    await drawn();
  });

  /** Turned over a chart, the wheel zooms one step out or in (#3214). */
  test('zoom with the wheel', async () => {
    await zoom('day');
    const pressed = page.locator('#system .zoom [aria-pressed="true"]');
    const steps: (string | null)[] = [];
    await page.locator('#system figure[data-metric="merges"]').hover();
    for (const turn of [100, -100, -100]) {
      const was = await pressed.textContent();
      await page.mouse.wheel(0, turn);
      await expect.poll(() => pressed.textContent(), SOON).not.toBe(was);
      steps.push(await pressed.textContent());
    }
    expect(steps).toEqual(['week', 'day', 'hour']);
  });

  /** In minutes, the median of the bar's merges, which four of them have between two. */
  test('hold the median of a day with many merges', async () => {
    await zoom('day');
    await expect
      .poll(says('data-metric="lead"'), SOON)
      .toBe(`lead per day: ${dayOf(weekBefore)} 70, ${dayOf(first)} 240`);
  });

  /** In minutes, the median of the bar's merges. The merge with no issue has none (#3210). */
  test('hold the time from an issue opening to its merge', async () => {
    await zoom('hour');
    await expect
      .poll(says('data-metric="lead"'), SOON)
      .toBe(`lead per hour: ${local(last)} 240`);
  });

  /** The queue, merges, issues, lines and the lead time, each on a canvas of its own. */
  test('are drawn on their canvases zoomed in', async () => {
    await zoom('minute');
    await drawn();
  });

  /** A zoom puts new canvases in the page, and each is drawn again. */
  test('are drawn again zoomed out', async () => {
    await zoom('minute');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per minute: ${local(first)} 1, ${local(second)} 1`);
    await zoom('hour');
    await expect
      .poll(says('data-metric="merges"'), SOON)
      .toBe(`merges per hour: ${local(last)} 2`);
    await drawn();
  });

  /** The only SVG left on the tab is the machines' flowcharts (#3764). */
  test('are no SVG any more', async () => {
    await drawn();
    const outside = await page
      .locator('#system svg')
      .evaluateAll(
        found => found.filter(svg => !svg.closest('figure.machine')).length,
      );
    expect(outside).toBe(0);
  });
});

/**
 * In one minute tf filed an issue for a failing main and the scheduled agent `tests-speed` filed one with its label. In the
 * next the bot filed one with no label and someone else filed a bug.
 */
describe('The chart of issues filed', () => {
  const tf = warmLoop(repo);
  beforeEach(async () => {
    const { cwd, seed } = tf();
    const agent = path.join(cwd, 'agents/tests-speed');
    mkdirSync(agent, { recursive: true });
    writeFileSync(
      path.join(agent, 'agent.json'),
      JSON.stringify({ cron: '0 4 * * *', label: 'speed', active: false }),
    );
    await seed({
      ...filed(12, first, 'thekevinbot', ['red', 'claim']),
      ...filed(13, first + 1000, 'thekevinbot', ['speed']),
      ...filed(14, second, 'thekevinbot', []),
      ...filed(15, second + 1000, 'octocat', ['bug']),
    });
    await open(tf());
  }, 60_000);

  /** So a night's backlog shows where it came from (#3246). It comes from tf's copy, never from GitHub (#3273). */
  test('splits each minute by failing main, scheduled agent and the author of the rest', async () => {
    await zoom('minute');
    await expect
      .poll(says('data-chart="filed"'), SOON)
      .toBe(
        `filed per minute: ${local(first)} failing main 1, ${local(first)} tests-speed 1, ${local(second)} octocat 1, ${local(second)} thekevinbot 1`,
      );
  });
});
