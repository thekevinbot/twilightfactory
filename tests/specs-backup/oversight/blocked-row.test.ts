/**
 * An issue blocked by an open issue waits by design, and its row in the pane says so with an emoji of its own, so it
 * no longer looks like one waiting for pickup (#2165). GitHub's blocked-by links are the source. Read through `tf state` and
 * the review site's copy of the pane, which draws rows with the mod's own look (#2370).
 */
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { type Browser, chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { wiremockEnv } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli, startLoop } from '../../utils/tf.ts';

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

interface Issue {
  number: number;
  blocked?: true;
  atWork?: true;
  status?: string;
}

let url: string;

// The review site's pane drawing these rows; the loop is stubbed at the browser, so /pane answers exactly them.
const openPane = async (issues: Issue[]) => {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  const state = {
    builtAt: new Date().toISOString(),
    main: { state: 'GO', label: 'tests due', tone: 'blue' },
    issues: issues.map(issue => ({ title: `title ${issue.number}`, state: 'open', status: 'UNCLAIMED', ...issue })),
  };
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state, settings: {}, agents: [] }) }),
  );
  await page.goto(new URL('mod/', url).href);
  await page.locator(`.mod-pane .issue-row[data-number="${issues[0]?.number}"]`).waitFor({ timeout: WAIT_MS });
  const cell = (number: number, name: 'emoji' | 'dot') => page.locator(`.mod-pane .issue-row[data-number="${number}"] .${name}`).textContent();
  return { emoji: (number: number) => cell(number, 'emoji'), dot: (number: number) => cell(number, 'dot') };
};

/** The pane's rows carry whether an open issue still blocks each one. */
describe('A blocked issue in the pane', () => {
  beforeAll(async () => {
    const cwd = await gitRepo();
    freeReviewPort(cwd);
    url = await serveReview(cwd);
  });

  /** An agent at work or an open pull request says more than the blocker does, so those rows keep their icons. */
  test('Work on it wins over the blocker', async () => {
    const pane = await openPane([
      { number: 2, blocked: true, atWork: true },
      { number: 1, blocked: true, status: 'PR' },
    ]);
    expect(await pane.emoji(2)).not.toBe('🚧');
    expect(await pane.emoji(1)).toBe('🏷️');
  }, 60_000);
});
