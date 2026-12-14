/**
 * The review site's right pane has its own tabs, `mod`, `review`, `files`, `trains` and `system` (#2866, #3238), in its top row, with the
 * selected tab's content below them (#2182). The tabs left the page header for the pane, so switching tabs redraws
 * only the pane and the chat column beside it stays as it was.
 */
import { cli } from '../../../utils/tf.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import { gitRepo } from '../../../utils/repos.ts';

// Port 0 takes a port the system has free, so specs in parallel never draw one already taken (#2511).
const freeReviewPort = (cwd: string) => writeFileSync(path.join(cwd, '.twilightfactory.toml'), '[review.server]\nport = 0\n');

const servers: ChildProcess[] = [];
afterAll(() => {
  for (const child of servers) {
    child.kill('SIGKILL');
  }
});

// Starts `tf review-server` in `cwd` and resolves the URL it prints. It lives until the file ends. A server that exits
// first fails with its stderr, so the cause shows in the run's log.
const serveReview = (cwd: string, env: NodeJS.ProcessEnv = process.env) => {
  const child = spawn(cli[0], [...cli.slice(1), 'review-server'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(child);
  return new Promise<string>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => {
      out += String(chunk);
      if (out.includes('\n')) {
        resolve(out.split('\n')[0] ?? '');
      }
    });
    child.stderr.on('data', chunk => {
      err += String(chunk);
    });
    child.on('exit', code => reject(new Error(`review-server exited ${code} before printing a URL:\n${err}`)));
  });
};

const WAIT_MS = 15_000;

let browser: Browser;
let url: string;
beforeAll(async () => {
  browser = await chromium.launch();
  const cwd = await gitRepo();
  freeReviewPort(cwd);
  url = await serveReview(cwd);
});
afterAll(async () => {
  await browser?.close();
});

const SNAPSHOT = {
  builtAt: new Date().toISOString(),
  main: { state: 'STOP' },
  issues: [{ number: 5, title: 'Agent at it', state: 'open', status: 'WORKING' }],
};

// The loop is stubbed at the browser, so the mod tab reads this snapshot.
const openSite = async (at = '') => {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: SNAPSHOT, settings: {}, agents: [] }) }),
  );
  await page.goto(new URL(at, url).href);
  return page;
};

const tabs = (page: Page) => page.locator('section.pane[aria-label="tf"] > nav.pages');

const current = (page: Page) => tabs(page).locator('a[aria-current="page"]').textContent();

/** The tabs are the pane's top row, in Kevin's order, and the old page header with its own links is gone. */
test("The tf pane's top row holds the mod, review, files, trains and system tabs", async () => {
  const page = await openSite();
  await tabs(page).waitFor({ timeout: WAIT_MS });
  expect(await tabs(page).locator('a').allInnerTexts()).toEqual(['mod', 'review', 'files', 'trains', 'system']);
  expect(await page.evaluate(() => document.querySelector('section.pane')?.firstElementChild?.matches('nav.pages'))).toBe(true);
  expect(await page.locator('.masthead').count()).toBe(0);
  expect(await current(page)).toBe('review');
}, 60_000);

/**
 * Each tab draws its content inside the pane, below the tabs, and names itself in the URL. A tab change loads no new
 * page, so a draft in the chat's box survives it.
 */
test('Switching tabs draws each one in the pane and leaves the chat as it was', async () => {
  const page = await openSite();
  const pane = page.locator('section.pane[aria-label="tf"]');
  await tabs(page).waitFor({ timeout: WAIT_MS });
  await page.getByRole('textbox', { name: 'message' }).fill('a draft');
  await page.evaluate(() => Object.assign(globalThis, { tfStayed: true }));

  const select = async (name: string, pathname: string, content: string) => {
    await tabs(page).getByRole('link', { name, exact: true }).click();
    await pane.locator(content).waitFor({ timeout: WAIT_MS });
    expect(new URL(page.url()).pathname).toBe(pathname);
    expect(await current(page)).toBe(name);
  };

  await select('mod', '/mod/', '.mod-pane .issue-row[data-number="5"]');
  expect(await pane.locator('#reviews').isVisible()).toBe(false);
  await select('trains', '/trains/', '#trains');
  expect(await pane.locator('.mod-pane').isVisible()).toBe(false);
  await select('files', '/files/', '#workbench');
  expect(await pane.locator('#trains').isVisible()).toBe(false);
  await select('review', '/', '#reviews');
  expect(await pane.locator('#workbench').isVisible()).toBe(false);

  expect(await page.evaluate(() => (globalThis as { tfStayed?: boolean }).tfStayed === true)).toBe(true);
  expect(await page.getByRole('textbox', { name: 'message' }).inputValue()).toBe('a draft');
}, 60_000);

/** A link to a tab opens the site with that tab selected, so the browser's back button and shared links work. */
test('Opening a tab by its URL selects that tab', async () => {
  const page = await openSite('mod/');
  await page.locator('section.pane .mod-pane .issue-row[data-number="5"]').waitFor({ timeout: WAIT_MS });
  expect(await current(page)).toBe('mod');
  expect(await page.locator('#reviews').isVisible()).toBe(false);
}, 60_000);
