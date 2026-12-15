/** 04-agent/03-start-agent, seen through the web pane. Specs moved from tests/specs-backup, one describe per old file. */
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import type { Browser } from 'playwright-core';
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';
import { afterAll } from 'vitest';
import { beforeAll } from 'vitest';
import { expect } from 'vitest';
import { onTestFinished } from 'vitest';
import { test } from 'vitest';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { describe } from 'vitest';

/**
 * The review site opens an issue inside its tf pane, the right column, from the issue's list row, the way the mod's
 * issue view takes over its pane; back returns to the list. The standalone `/issues/<N>` page is gone (#2119). A click
 * on a row opens it, as Enter does (#2647). Its start agent button follows the session's live
 * agents, as the mod's does (#2144). The list sits on the pane's `mod` tab, at `/mod/` (#2182).
 */
describe('oversight/review/review-site-pane-issue', () => {
  // Port 0 takes a port the system has free, so specs in parallel never draw one already taken (#2511).
  const freeReviewPort = (cwd: string) =>
    writeFileSync(
      path.join(cwd, '.twilightfactory.toml'),
      '[review.server]\nport = 0\n',
    );

  const servers: ChildProcess[] = [];
  afterAll(async () => {
    for (const child of servers) {
      child.kill('SIGKILL');
    }

    await browser?.close();
  });

  // Starts `tf review-server` in `cwd` and resolves the URL it prints. It lives until the file ends. A server that exits
  // first fails with its stderr, so the cause shows in the run's log.
  const serveReview = (cwd: string, env: NodeJS.ProcessEnv = process.env) => {
    const child = spawn(cli[0], [...cli.slice(1), 'review-server'], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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
      child.on('exit', code =>
        reject(
          new Error(
            `review-server exited ${code} before printing a URL:\n${err}`,
          ),
        ),
      );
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

  const SNAPSHOT = {
    builtAt: new Date().toISOString(),
    main: { state: 'STOP' },
    issues: [
      { number: 5, title: 'Agent at it', state: 'open', status: 'WORKING' },
      {
        number: 6,
        title: 'Nobody yet',
        state: 'open',
        status: 'UNCLAIMED',
        pullRequests: [],
      },
    ],
  };

  const detail = (number: number) => ({
    number,
    title: number === 6 ? 'Nobody yet' : 'Agent at it',
    url: `https://github.com/thekevinscott/twilightfactory/issues/${number}`,
    state: 'open',
    author: 'thekevinscott',
    labels: [],
    body: `Body of **${number}**.`,
    comments: [],
  });

  // The session's live agents the loop serves beside the state: #5's issue agent, in its worktree.
  const LIVE = [{ description: 'issue #5', cwd: '/repo/.worktrees/issue-5' }];

  // The loop is stubbed at the browser, so the page reads exactly this snapshot, these live agents and these issues.
  const openSite = async (live: object[] = LIVE) => {
    const page: Page = await browser.newPage({
      viewport: { width: 1600, height: 900 },
    });
    onTestFinished(() => page.close());
    await page.route('**/api/pane*', route =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          state: SNAPSHOT,
          settings: {},
          agents: [],
          live,
        }),
      }),
    );
    await page.route('**/api/issue?*', route => {
      const number = Number(
        new URL(route.request().url()).searchParams.get('number'),
      );
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(detail(number)),
      });
    });
    await page.goto(new URL('mod/', url).href);
    await page
      .locator('.mod-pane .issue-row[data-number="6"]')
      .waitFor({ timeout: WAIT_MS });
    return page;
  };

  const pane = (page: Page) =>
    page.locator('section.pane[aria-label="tf"] .mod-pane');

  /**
   * The loop answers a start press once it adds `claim`; the mod's spawn runs later and may refuse it, writing the kind
   * to the agent's state file, which the pane's snapshot carries on the issue's row. The browser then shows the mod's
   * toast with that kind's label, never the refusal's text (#835, #2395). A click on the row opens it (#2647).
   */
  test('A start the mod refuses after the loop accepted it shows the mod label for its kind', async () => {
    const page = await openSite();
    let pressed = false;
    await page.route('**/api/issues/6/start', route => {
      pressed = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
    await page.route('**/api/pane*', route => {
      const issues = SNAPSHOT.issues.map(issue =>
        pressed && issue.number === 6
          ? {
              ...issue,
              refusal: { kind: 'hook-refused', text: 'boom from the hook' },
            }
          : issue,
      );
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          state: { ...SNAPSHOT, issues },
          settings: {},
          agents: [],
          live: LIVE,
        }),
      });
    });
    await pane(page).locator('.issue-row[data-number="6"] .title').click();
    await pane(page)
      .locator('.issue-view [data-start]')
      .waitFor({ timeout: WAIT_MS });
    await pane(page).locator('.issue-view [data-start]').click();
    const failure = pane(page).locator('.issue-view .start-failure');
    await expect
      .poll(
        () =>
          failure
            .count()
            .then(count => (count ? failure.textContent() : undefined)),
        { timeout: WAIT_MS },
      )
      .toBe('tf: no agent on #6: a hook or permission rule refused it');
    expect(await page.content()).not.toContain('boom from the hook');
  }, 60_000);
});
