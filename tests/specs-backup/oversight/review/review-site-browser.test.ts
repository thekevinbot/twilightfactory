/**
 * The review site as a user sees it, in Chromium, against a review server that reads through tf's loop (#1474), from
 * #1513. It covers one card at a time (#1473), no counts (#1501, #1505), the level filter (#2589), Mark reviewed
 * (#1506), no Skip (#1946), and live reload (#1482).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest';
import { pushingCheckout } from '../../../utils-scheduled-to-be-deleted/review-repos.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { startLoop, cli } from '../../../utils/tf.ts';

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

const FLAGS: Record<string, string> = {
  aaaa: 'target = "pr"\nlevel = 0\ncomment = "Changes a machine."\nsource = "issue #1513"\n',
  bbbb: 'target = "pr"\nlevel = 2\ncomment = "A guess made alone."\nsource = "issue #1513"\n',
  cccc: 'target = "pr"\nlevel = 4\ncomment = "For the record."\nsource = "issue #1513"\n',
};

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, encoding: 'utf8' }).trim();

const review = (cwd: string, hash: string, toml: string) => {
  const dir = path.join(cwd, '.tf', 'review', hash);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'comment.toml'), toml);
};

// The flags are on origin/main, which Mark reviewed commits onto as the checkout's user, and origin pushes to a bare
// repo of the test's own.
const serveSite = async (flags: Record<string, string>) => {
  const { cwd, bare } = await pushingCheckout(template => {
    git(template, 'config', 'user.name', 'tf');
    git(template, 'config', 'user.email', 'tf@example.com');
    for (const [hash, toml] of Object.entries(flags)) {
      review(template, hash, toml);
    }
    if (Object.keys(flags).length > 0) {
      git(template, 'add', '.tf');
      git(template, 'commit', '-q', '-m', 'flags');
      git(template, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    }
  });
  freeReviewPort(cwd);
  const { log } = await wiremockRequests();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('review/review-files', log, 'gho_review') });
  return { cwd, bare, url: await serveReview(cwd, env) };
};

const openPage = async (url: string) => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.goto(url);
  return page;
};

const openSite = async (flags: Record<string, string>) => {
  const { cwd, bare, url } = await serveSite(flags);
  return { cwd, bare, page: await openPage(url) };
};

// One server on FLAGS for the tests that only read it; a test that marks a card or changes the flags starts its own.
let shared: string;
beforeAll(async () => {
  shared = (await serveSite(FLAGS)).url;
}, 60_000);

const levels = async (page: Page) => {
  await page.getByRole('button', { name: 'All', exact: true }).waitFor({ timeout: WAIT_MS });
  return (await page.locator('.deck .levels button').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
};

// Counts such as "3 open", and positions such as "2 of 3".
const COUNT = /\b\d+ (?:open|unreviewed|reviewed|at level)\b/;
const POSITION = /\b\d+ ?(?:\/|of) ?\d+\b/;

const visibleText = async (page: Page) => (await page.locator('body').allInnerTexts()).join('\n');

// The number of cards on the page once the one holding `text` shows.
const cardsShowing = async (page: Page, text: string) => {
  await page.locator('article.card', { hasText: text }).waitFor({ timeout: WAIT_MS });
  return await page.locator('article.card').count();
};

/**
 * The site is a feed to dip into, not an inbox to clear, so it shows no totals and no "2 of 3" (#1501, #1505). Its
 * level buttons are plain filters with no counts (#2589, #2608). Stepping stops at either end instead of wrapping.
 */
test('The review page shows one card at a time, stepped by the arrow buttons and keys, with no counts or position', async () => {
  const page = await openPage(shared);
  const back = page.getByRole('button', { name: 'previous' });
  const forward = page.getByRole('button', { name: 'next' });

  expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
  expect(await back.isDisabled()).toBe(true);
  expect(await levels(page)).toEqual(['All', 'L0', 'L2', 'L4']);
  expect(await visibleText(page)).not.toMatch(COUNT);
  expect(await visibleText(page)).not.toMatch(POSITION);

  await forward.click();
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  await page.keyboard.press('ArrowRight');
  expect(await cardsShowing(page, 'For the record.')).toBe(1);
  expect(await forward.isDisabled()).toBe(true);
  await page.keyboard.press('ArrowRight');
  expect(await cardsShowing(page, 'For the record.')).toBe(1);

  await page.keyboard.press('ArrowLeft');
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  await back.click();
  expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
}, 45_000);

/**
 * Mark reviewed moves on to the next unreviewed card (#2589), and the page still shows no counts. The marked card stays
 * reachable by the arrows, marked as waiting on its pull request. A card has no Skip button (#1946).
 */
test('Mark reviewed moves to the next unreviewed card, and a card has no Skip button', async () => {
  const { bare, page } = await openSite(FLAGS);
  expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
  expect(await page.getByRole('button', { name: 'Skip' }).count()).toBe(0);

  await page.keyboard.press('ArrowRight');
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  await page.getByRole('button', { name: 'Mark reviewed' }).click();
  expect(await cardsShowing(page, 'For the record.')).toBe(1);
  expect(await levels(page)).toEqual(['All', 'L0', 'L2', 'L4']);
  expect(await visibleText(page)).not.toMatch(COUNT);
  expect(await visibleText(page)).not.toMatch(POSITION);

  await page.keyboard.press('ArrowRight');
  await page.locator('article.card .status', { hasText: 'marked reviewed; its PR merges into main' }).waitFor({ timeout: WAIT_MS });
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  expect(await page.getByRole('button', { name: 'Mark reviewed' }).count()).toBe(0);
  expect(git(bare, 'diff', '--name-only', 'review-marks^', 'review-marks')).toBe('.tf/review/bbbb/comment.toml');
}, 45_000);

/**
 * Clicking a level leaves only that level's cards in the deck, so Kevin can work one level at a time (#2589). The
 * extra flag shares its pull request with the others, so the deck groups it beside them (#2590) and All has a card
 * after it.
 */
test("Clicking a level leaves only that level's cards reachable by the arrows", async () => {
  const { page } = await openSite({ ...FLAGS, dddd: 'target = "pr"\nlevel = 0\ncomment = "Another machine."\nsource = "issue #1513"\n' });
  const forward = page.getByRole('button', { name: 'next' });
  expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);

  await page.getByRole('button', { name: 'L0', exact: true }).click();
  expect(await page.getByRole('button', { name: 'L0', exact: true }).getAttribute('aria-pressed')).toBe('true');
  await forward.click();
  expect(await cardsShowing(page, 'Another machine.')).toBe(1);
  expect(await forward.isDisabled()).toBe(true);
  await page.keyboard.press('ArrowRight');
  expect(await cardsShowing(page, 'Another machine.')).toBe(1);

  await page.getByRole('button', { name: 'All', exact: true }).click();
  await forward.click();
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
}, 45_000);

/** A flag an agent commits while the page is open appears on its own, so Kevin never has to reload. */
test('With the review page open, a new review file shows up without a reload', async () => {
  const { cwd, page } = await openSite({});
  await page.getByText('No review files in .tf/review/.').waitFor({ timeout: WAIT_MS });

  review(cwd, 'ffff', 'target = "pr"\nlevel = 3\ncomment = "Shows by itself."\n');

  expect(await cardsShowing(page, 'Shows by itself.')).toBe(1);
}, 45_000);

/** The URL's fragment names the card on screen, so a reload, a shared link and back or forward land on it (#1947). */
test("The page's URL fragment follows the card on screen, and opening a fragment shows its card", async () => {
  const page = await openPage(shared);
  expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
  expect(new URL(page.url()).hash).toBe('#aaaa');

  await page.keyboard.press('ArrowRight');
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  expect(new URL(page.url()).hash).toBe('#bbbb');
  await page.getByRole('button', { name: 'next' }).click();
  expect(await cardsShowing(page, 'For the record.')).toBe(1);
  expect(new URL(page.url()).hash).toBe('#cccc');

  await page.goBack();
  expect(await cardsShowing(page, 'A guess made alone.')).toBe(1);
  expect(new URL(page.url()).hash).toBe('#bbbb');
  await page.goForward();
  expect(await cardsShowing(page, 'For the record.')).toBe(1);

  await page.reload();
  expect(await cardsShowing(page, 'For the record.')).toBe(1);
  expect(new URL(page.url()).hash).toBe('#cccc');
}, 45_000);

/**
 * A failed Mark reviewed says so. The page used to ignore the answer and reload, so a failure left the card unmarked
 * with no reason (#2251). The loop answers 404 when it can't find the file, and a broken loop answers 500.
 */
test.skip.each([
  { status: 500, body: { error: 'git push failed' }, says: /git push failed/ },
  { status: 404, body: { found: false }, says: /not found|404/i },
])(
  'When Mark reviewed answers $status, the page shows an error and the card is not marked pending',
  async ({ status, body, says }) => {
    const page = await openPage(shared);
    expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
    await page.route('**/api/reviews/*/reviewed', route => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }));

    await page.getByRole('button', { name: 'Mark reviewed' }).click();

    await page.getByRole('alert').filter({ hasText: says }).waitFor({ timeout: WAIT_MS });
    expect(await cardsShowing(page, 'Changes a machine.')).toBe(1);
    expect(await page.locator('article.card.pending').count()).toBe(0);
    expect(await page.locator('article.card .status', { hasText: 'marked reviewed' }).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Mark reviewed' }).isEnabled()).toBe(true);
  },
  45_000,
);
