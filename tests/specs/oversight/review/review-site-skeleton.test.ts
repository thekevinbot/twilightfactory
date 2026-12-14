/**
 * While a review site tab waits for its data, it draws grey placeholders in the shape of its cards and charts (#3326).
 * On a real repository `/api/analytics` took 21 seconds, and the analytics tab stayed a blank page all that time, which
 * read as broken. The specs hold the tab's reads in the browser, so the wait lasts as long as they need.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { type Browser, chromium, type Route } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { wiremockEnv } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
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

const WAIT_MS = 20_000;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

let site: string;
beforeAll(async () => {
  const cwd = await gitRepo();
  freeReviewPort(cwd);
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('state/red', undefined, 'gho_review') });
  site = await serveReview(cwd, env);
});

const open = async () => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  return { url: site, page };
};

/** Each tab with slow data shows its shape at once, never a blank page. */
describe('Skeleton placeholders while a tab loads', () => {
  /**
   * A direct load of `/system/` whose read has not answered shows a throughput card with a placeholder for each of
   * its five charts, lead (#3210) and the queue's (#3245) among them, and a tokens card. Once the read answers, the
   * placeholders give way to the real cards.
   */
  test('The system tab shows skeleton cards and charts until its data arrives', async () => {
    const { url, page } = await open();
    const held: Route[] = [];
    await page.route('**/api/analytics', route => {
      held.push(route);
    });
    await page.goto(new URL('/system/', url).href);

    const skeleton = page.locator('#system .skeleton');
    await skeleton.waitFor({ timeout: WAIT_MS });
    expect(await skeleton.getAttribute('aria-busy')).toBe('true');
    expect(await skeleton.locator('.card').count()).toBe(2);
    expect(await skeleton.locator('.bone.chart').count()).toBe(5);

    await expect.poll(() => held.length, { timeout: WAIT_MS }).toBeGreaterThan(0);
    for (const route of held.splice(0)) {
      await route.continue();
    }
    await page.locator('#system section.card.tokens').waitFor({ timeout: WAIT_MS });
    expect(await skeleton.count()).toBe(0);
  }, 90_000);

  /** A direct load of `/trains` whose reads have not answered shows placeholder lanes, not a blank board. */
  test('The trains tab shows skeleton lanes until its first view arrives', async () => {
    const { url, page } = await open();
    const held: Route[] = [];
    await page.route(/\/api\/(?:system|machines)/, route => {
      held.push(route);
    });
    await page.goto(new URL('/trains', url).href);

    const skeleton = page.locator('#trains .skeleton');
    await skeleton.waitFor({ timeout: WAIT_MS });
    expect(await skeleton.getAttribute('aria-busy')).toBe('true');
    expect(await skeleton.locator('.bone').count()).toBeGreaterThan(0);
  }, 90_000);
});
