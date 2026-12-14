/**
 * An issue an open issue blocks sits in the mod pane as a child row under its blocker, the way a sub-issue sits under
 * its epic, and goes back to its own place once nothing open blocks it (#2170). GitHub's blocked-by links are the
 * source, and the tree order lives in the shared pane look, so the browser copy of the pane lists the same rows. Read
 * through that browser copy and `tf state` (#2370).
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

const issue = (number: number, blockedBy?: number[]) => ({
  number,
  title: `title ${number}`,
  state: 'open',
  status: 'UNCLAIMED',
  pullRequests: [],
  ...(blockedBy ? { blockedBy } : {}),
});

let url: string;

// Each row the review site's pane draws as `#N`, indented under the top-level row it sits beneath. The loop is stubbed
// at the browser, so /pane answers exactly these issues.
const drawn = async (issues: ReturnType<typeof issue>[]) => {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  onTestFinished(() => page.close());
  const state = { builtAt: new Date().toISOString(), main: { state: 'GO', label: 'tests due', tone: 'blue' }, issues };
  await page.route('**/api/pane*', route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ state, settings: {}, agents: [] }) }),
  );
  const read = page.waitForResponse('**/api/pane*', { timeout: WAIT_MS });
  await page.goto(new URL('mod/', url).href, { timeout: WAIT_MS });
  await read;
  await page.locator(`.mod-pane .issue-row[data-number="${issues[0]?.number}"]`).waitFor({ timeout: WAIT_MS });
  const rows = await page
    .locator('.mod-pane .issue-row')
    .evaluateAll(each => each.map(row => ({ number: (row as HTMLElement).dataset.number, sub: row.classList.contains('sub') })));
  let head: string | undefined;
  return rows.map(({ number, sub }) => {
    if (!sub) {
      head = number;
      return `#${number}`;
    }
    return `  #${head} > #${number}`;
  });
};

/** The tree order the terminal pane and its browser copy both draw. */
describe('A blocked issue in the pane', () => {
  beforeAll(async () => {
    const cwd = await gitRepo();
    freeReviewPort(cwd);
    url = await serveReview(cwd);
  });

  /**
   * Kevin's example from 2026-12-09: each blocked issue sits under its blocker. One with several open blockers sits under
   * the lowest-numbered of them, a rule that holds still between ticks.
   */
  test('It sits under its blocker, the lowest-numbered when there are several', async () => {
    const issues = [issue(2152, [2107]), issue(2149, [2104]), issue(2146, [2106, 2104]), issue(2109, [2106]), issue(2107), issue(2106), issue(2104)];
    expect(await drawn(issues)).toEqual(['#2107', '  #2107 > #2152', '#2106', '  #2106 > #2109', '#2104', '  #2104 > #2149', '  #2104 > #2146']);
  }, 60_000);

  /** Once its blockers close, GitHub lists none open, and the issue goes back to its own place in the list. */
  test('It goes back to its own place once nothing open blocks it', async () => {
    expect(await drawn([issue(3, []), issue(2), issue(1)])).toEqual(['#3', '#2', '#1']);
  }, 60_000);

  /** A blocker the pane doesn't list at the top level, such as an iceboxed issue, leaves the blocked issue where it is. */
  test('It stays at the top level when its blocker is not listed', async () => {
    expect(await drawn([issue(3, [9]), issue(2)])).toEqual(['#3', '#2']);
  }, 60_000);

  /** A chain nests under the issue at its head, so a row never sits two levels deep; a cycle leaves both rows in place. */
  test('A chain nests under its head and a cycle stays flat', async () => {
    expect(await drawn([issue(3, [2]), issue(2, [1]), issue(1)])).toEqual(['#1', '  #1 > #3', '  #1 > #2']);
    expect(await drawn([issue(2, [1]), issue(1, [2])])).toEqual(['#2', '#1']);
  }, 60_000);
});

/** The loop learns which issues block each one from GitHub's issue events, and the pane gets their numbers. */
describe("The pane's issue list", () => {
  /**
   * The blocker numbers come with the issue events tf already gets (#2183). In the fixture #3 has an open blocker, #1, and a
   * closed one; #4's only blocker has closed.
   */
  test('It names the open blockers of each blocked issue', async () => {
    const cwd = await gitRepo();
    const env = startLoop(cwd, { ...process.env, ...wiremockEnv('pane-issues/list', undefined, 'gho_blockers') });
    const state = async () => {
      const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
      const rows: { number: number; blockedBy?: number[] }[] = JSON.parse(stdout).issues;
      return rows.filter(({ number }) => number === 3 || number === 4).map(({ number, blockedBy }) => ({ number, blockedBy }));
    };
    await expect.poll(state, { timeout: 30_000 }).toEqual([
      { number: 4, blockedBy: undefined },
      { number: 3, blockedBy: [1] },
    ]);
  }, 60_000);
});
