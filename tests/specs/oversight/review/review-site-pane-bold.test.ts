/**
 * The review site's copy of the mod pane draws every text style the shared pane look names, bold included, so it
 * matches the terminal pane (#2156). The mod draws a due release's label in bold; the browser used to drop it. The pane is the right column's `mod`
 * tab, at `/mod/` (#2182). The status row sits in the page's top row (#2181).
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

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const serve = (cwd: string) => serveReview(cwd);

const openSite = async (release: { due: boolean }) => {
  const cwd = await gitRepo();
  freeReviewPort(cwd);
  const url = await serve(cwd);
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  const snapshot = { builtAt: new Date().toISOString(), main: { state: 'STOP' }, release, issues: [] };
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: snapshot, settings: {}, agents: [] }) }),
  );
  await page.goto(new URL('mod/', url).href);
  return page;
};

const releaseWeight = async (page: Page, text: string) => {
  const label = page.locator('header.status-bar .status-row button', { hasText: text }).locator('span');
  await label.waitFor({ timeout: 15_000 });
  return Number(await label.evaluate(element => getComputedStyle(element).fontWeight));
};

/** A due release's label is bold, as the mod draws it, and a release not yet due stays at normal weight. */
test('The review site draws the pane look bold text in bold', async () => {
  expect(await releaseWeight(await openSite({ due: true }), 'release due')).toBeGreaterThanOrEqual(700);
  expect(await releaseWeight(await openSite({ due: false }), 'release')).toBeLessThan(700);
}, 60_000);
