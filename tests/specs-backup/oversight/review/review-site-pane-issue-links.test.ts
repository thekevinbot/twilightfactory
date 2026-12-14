/**
 * An issue the tf pane shows on the review site often links other issues in its body and comments. A click on one of
 * those opens it in the pane's own issue view, as a row does, so the page and its chat column stay in place (#2151).
 * Before, the link left the page for GitHub in the same tab.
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
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const SNAPSHOT = {
  builtAt: new Date().toISOString(),
  main: { state: 'STOP' },
  issues: [{ number: 6, title: 'Nobody yet', state: 'open', status: 'UNCLAIMED', pullRequests: [] }],
};

// #6 names #42 in its body and in a comment, as a bare URL and as a markdown link.
const detail = (number: number) => ({
  number,
  title: number === 6 ? 'Nobody yet' : 'The other one',
  url: `https://github.com/o/r/issues/${number}`,
  state: 'open',
  author: 'thekevinscott',
  labels: [],
  body: number === 6 ? 'Part of [the epic](https://github.com/o/r/issues/42).' : 'Body of the other one.',
  comments: number === 6 ? [{ author: 'thekevinscott', createdAt: '2026-12-09T00:00:00Z', body: 'See https://github.com/o/r/issues/42' }] : [],
});

let url: string;
beforeAll(async () => {
  const cwd = await gitRepo();
  freeReviewPort(cwd);
  url = await serveReview(cwd);
});

// The loop is stubbed at the browser, so the page reads exactly this snapshot and these issues.
const openIssue = async () => {
  const page: Page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: SNAPSHOT, settings: {}, agents: [], live: [] }) }),
  );
  await page.route('**/api/issue?*', route => {
    const number = Number(new URL(route.request().url()).searchParams.get('number'));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail(number)) });
  });
  await page.route('https://github.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>github</p>' }));
  await page.goto(new URL('mod/', url).href);
  const row = page.locator('.mod-pane .issue-row[data-number="6"]');
  await row.waitFor({ timeout: WAIT_MS });
  await row.focus();
  await page.keyboard.press('Enter');
  await page.locator('.mod-pane .issue-view h2', { hasText: '#6 Nobody yet' }).waitFor({ timeout: WAIT_MS });
  return page;
};

/** A markdown link to an issue in the shown issue's body opens that issue in the pane, and the page stays put. */
test('An issue link in the tf pane issue body opens that issue in the pane', async () => {
  const page = await openIssue();
  const before = page.url();
  await page.locator('.mod-pane .issue-view .markdown a', { hasText: 'the epic' }).click();
  await page.locator('.mod-pane .issue-view h2', { hasText: '#42 The other one' }).waitFor({ timeout: WAIT_MS });
  expect(page.url()).toBe(before);
}, 60_000);

/** A bare issue URL in a comment opens that issue in the pane as well. */
test('An issue link in a tf pane issue comment opens that issue in the pane', async () => {
  const page = await openIssue();
  const before = page.url();
  await page.locator('.mod-pane .issue-view .comment a', { hasText: 'https://github.com/o/r/issues/42' }).click();
  await page.locator('.mod-pane .issue-view h2', { hasText: '#42 The other one' }).waitFor({ timeout: WAIT_MS });
  expect(page.url()).toBe(before);
}, 60_000);
