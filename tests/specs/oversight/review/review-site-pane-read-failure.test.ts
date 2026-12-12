/**
 * The review site's mod pane shows its own failed reads in its ERROR rows (#2152), as the terminal pane shows its own
 * failed `tf` reads there. The loop's snapshot never carries that text, so the browser has to set it from its /api read.
 */
import { cli } from '../../../utils/tf.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { type Browser, chromium, type Page, type Route } from 'playwright-core';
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

// The loop is stubbed at the browser, so the page's read of /api/pane answers as `answer` does.
const openSite = async (answer: (route: Route) => Promise<void>) => {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  await page.route('**/api/pane*', answer);
  await page.goto(new URL('mod/', url).href);
  return page;
};

/** A read the loop answers with an error shows that error's text under ERROR. */
test('The mod pane shows a failed pane read in its error rows', async () => {
  const page = await openSite(route =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'tf state exited 1: boom' }) }),
  );
  const rows = page.locator('.mod-pane .failure-rows');
  await rows.waitFor({ timeout: WAIT_MS });
  expect(await rows.locator('.heading').textContent()).toBe('ERROR');
  expect(await rows.locator('.detail').textContent()).toBe('tf state exited 1: boom');
}, 60_000);

/** A read that never reaches the loop says tf isn't running under ERROR. */
test('The mod pane shows an unreachable loop in its error rows', async () => {
  const page = await openSite(route => route.abort());
  const rows = page.locator('.mod-pane .failure-rows');
  await rows.waitFor({ timeout: WAIT_MS });
  expect(await rows.locator('.detail').textContent()).toBe("tf isn't running");
}, 60_000);
