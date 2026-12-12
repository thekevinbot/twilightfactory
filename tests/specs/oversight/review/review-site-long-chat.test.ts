/**
 * A long chat must not hold up the rest of the review page (#2247). On 2026-12-09 the pane's first row took 17 to 19 s
 * to appear while the page replayed a long session's transcript, though the pane's own data came back in 0.5 s. The
 * pane's list, on the `mod` tab at `/mod/`, and the first review card, on the `review` tab at `/`, each draw while the
 * whole chat streams in (#2182). How fast they draw is a timing budget, in tests/specs/budget/review-long-chat.test.ts, so a
 * slow runner can't fail this spec (#2293).
 */
import { cli } from '../../../utils/tf.ts';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { type Browser, chromium } from 'playwright-core';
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

const WAIT_MS = 30_000;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const serve = (cwd: string) => serveReview(cwd);

const SNAPSHOT = {
  builtAt: new Date().toISOString(),
  main: { state: 'GO', label: 'passing', tone: 'green' },
  issues: [
    { number: 5, title: 'Agent at it', state: 'open', status: 'WORKING' },
    { number: 6, title: 'Nobody yet', state: 'open', status: 'UNCLAIMED' },
  ],
};

const REVIEW = {
  hash: 'abcd1234',
  target: 'pr',
  commit: null,
  file: null,
  line: null,
  level: 2,
  html: '<p>A guess made alone.</p>',
  source: 'issue #2247',
  created: '2026-12-09T10:00:00.000Z',
  images: [],
  reviewed: false,
  reviewedBy: null,
  reviewedOn: null,
  pending: false,
};

// A long session as tf's loop streams it: 800 turns of about 1 KB each, near 800 KB in all. The stream asks the page
// not to reconnect within the test, so it replays once.
const longChat = () => {
  const text = 'A long answer that goes on. '.repeat(36);
  const turns = Array.from({ length: 800 }, (_, i) => ({ at: 1000 + i, role: i % 2 === 0 ? 'user' : 'assistant', text: `${i} ${text}` }));
  const events = turns.map(turn => `event: turn\ndata: ${JSON.stringify(turn)}\n\n`).join('');
  return `retry: 600000\n\n: tf\n\nevent: reset\ndata: {}\n\n${events}`;
};

// Loads `tab` with the long chat streaming in and waits until the whole chat and `selector` are on the page.
const drawn = async (url: string, tab: string, selector: string) => {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  const chat = longChat();
  await page.route('**/api/chat/stream*', route =>
    route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: chat }),
  );
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state: SNAPSHOT, settings: {}, agents: [] }) }),
  );
  await page.route('**/api/reviews', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([REVIEW]) }));
  await page.goto(new URL(tab, url).href);
  await page.locator('.chat-log .message').filter({ hasText: /^799 / }).waitFor({ state: 'attached', timeout: WAIT_MS });
  await page.locator(selector).waitFor({ timeout: WAIT_MS });
  return page;
};

/**
 * With an 800 KB chat streamed in, the mod tab still draws the pane's issue rows, the review tab draws the first review
 * card, and the chat shows its last turn. Nothing here depends on speed: the paint time is checked in tests/specs/budget
 * (#2293).
 */
test('The review site draws the pane and the first card while a long chat streams in', async () => {
  const cwd = await gitRepo();
  freeReviewPort(cwd);
  const url = await serve(cwd);
  const mod = await drawn(url, 'mod/', '.mod-pane .issue-row[data-number="6"]');
  await mod.locator('.mod-pane .issue-row[data-number="5"]').waitFor({ timeout: WAIT_MS });
  const review = await drawn(url, '/', '#reviews article.card');
  const card = review.locator('#reviews article.card').filter({ hasText: 'A guess made alone.' });
  await card.waitFor({ timeout: WAIT_MS });
  expect(await card.count()).toBe(1);
}, 90_000);
