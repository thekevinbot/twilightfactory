import type { Page } from 'playwright-core';
import { openPage } from './browser.ts';
import { serveWebPane } from './web-pane.ts';

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

// The local hour we are in, on which the charts' hourly buckets start.
export const thisHour = () => {
  const hour = new Date();
  hour.setMinutes(0, 0, 0);
  return hour.getTime();
};

// A time as the charts name it: the machine's local time, to the minute.
export const local = (at: number) => {
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

// What draws last on the tab: its last chart and its last machine's diagram. Each comes with a large library, which holds
// the page's one thread as it loads.
const LAST_DRAWN = [
  '[data-chart="filed"] canvas[style]',
  '[data-machine="train"] svg',
];

// The system tab of the review site at `url`, all of it drawn.
export const drawnTab = async (url: string) => {
  const { page } = await openPage(new URL('/system/', url).href);
  for (const last of LAST_DRAWN) {
    await page.locator(`#system ${last}`).waitFor({ timeout: 20_000 });
  }
  return page;
};

// The review site's system tab, open beside a running loop.
export const systemTab = async (cwd: string, env: Record<string, string>) => {
  const { url, stop } = await serveWebPane({ cwd, env });
  return { page: await drawnTab(url), stop };
};

// A table's rows: the day or agent each is for, then its cells.
export const rows = (page: Page, table: string, key: string) =>
  page
    .locator(`#system ${table} tr[data-${key}]`)
    .evaluateAll(
      (found, name) =>
        found.map(row => [
          row.getAttribute(`data-${name}`),
          ...[...row.querySelectorAll('[data-kind]')].map(cell => [
            cell.getAttribute('data-kind'),
            cell.textContent,
          ]),
        ]),
      key,
    );

// What a chart's canvas says it holds, for a reader without the picture.
export const chart = (page: Page, figure: string) =>
  page.locator(`#system figure[${figure}] canvas`).getAttribute('aria-label');
