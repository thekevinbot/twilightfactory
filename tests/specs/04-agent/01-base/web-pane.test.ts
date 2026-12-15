/** 04-agent/01-base, seen through the web pane. Specs moved from tests/specs-backup, one describe per old file. */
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
 * The review site draws tf's mod pane in its right column (#2103), part of the epic that makes the site a browser copy
 * of Claude Code with the pane. The status row and the issue list read tf's snapshot and show what the terminal pane
 * shows: the same columns, labels, order, colours and epic expansion. The pane sits beside the chat, not inside it,
 * and the chat keeps its own width (#2122). It reads the loop's /pane, the mod's own snapshot in one read, and shows an
 * agent at work and a row that just closed as the mod does (#2123), from the session's live agents the loop serves
 * with it (#2144). The status row sits across the top of the page, above the chat and the pane (#2181). The pane
 * opens on its `mod` tab, at `/mod/` (#2182).
 */
describe('oversight/review/review-site-mod-pane', () => {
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
  beforeAll(async () => {
    browser = await chromium.launch();

    const cwd = await gitRepo();
    freeReviewPort(cwd);
    url = await serveReview(cwd, { ...process.env, ...FADE_ENV });
  });

  // A closed row holds and fades for a second and a half, not the 6.5 s a person sees, as the mod's fade specs set it (#3051).
  const FADE_ENV = { TF_FADE_HOLD_MS: '1000', TF_FADE_MS: '500' };

  let url: string;

  // A snapshot as tf's loop answers /state: main being fixed, a release due, and issues in every shape the list draws.
  const SNAPSHOT = {
    builtAt: new Date().toISOString(),
    main: { state: 'STOP', fixing: [7], label: 'fixing #7', tone: 'orange' },
    release: { due: true },
    issues: [
      { number: 5, title: 'Agent at it', state: 'open', status: 'WORKING' },
      { number: 6, title: 'Nobody yet', state: 'open', status: 'UNCLAIMED' },
      {
        number: 8,
        title: 'Tests failed',
        state: 'open',
        status: 'TESTS_FAILED',
        pullRequests: [13],
        note: 'tf: tests failed',
      },
      {
        number: 9,
        title: 'An epic',
        state: 'open',
        status: 'WORKING',
        progress: { done: 1, total: 3 },
        subIssues: [
          {
            number: 10,
            title: 'In review',
            state: 'open',
            status: 'PR',
            pullRequests: [12],
          },
          {
            number: 11,
            title: 'Done already',
            state: 'closed',
            status: 'MERGED',
          },
          {
            number: 14,
            title: 'Stuck one',
            state: 'open',
            status: 'STUCK',
            pullRequests: [15],
          },
        ],
      },
    ],
  };

  // The session's live agents the loop serves beside the state: #5's issue agent, in its worktree.
  const LIVE = [{ description: 'issue #5', cwd: '/repo/.worktrees/issue-5' }];

  // Every issue number the page ever drew as a fading row, from before the first poll draws anything.
  const watchFading = (page: Page) =>
    page.addInitScript(() => {
      const seen = new Set<string>();
      (globalThis as unknown as { fadingSeen: Set<string> }).fadingSeen = seen;
      new MutationObserver(() => {
        for (const row of document.querySelectorAll<HTMLElement>(
          '.mod-pane .issue-row.fading',
        )) {
          seen.add(row.dataset.number ?? '');
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
      });
    });

  // The loop is stubbed at the browser, so the page reads exactly these snapshots: each read of /pane answers the next
  // one, and the last one from then on.
  const openSite = async (
    states: object[] = [SNAPSHOT],
    live: object[] = LIVE,
    issue: object = { number: 6, state: 'closed', stateReason: 'not_planned' },
  ) => {
    const page: Page = await browser.newPage({
      viewport: { width: 1600, height: 900 },
    });
    onTestFinished(() => page.close());
    let reads = 0;
    await page.route('**/api/pane*', route => {
      const state = states[Math.min(reads, states.length - 1)];
      reads += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ state, settings: {}, agents: [], live }),
      });
    });
    await page.route('**/api/issue*', route =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(issue),
      }),
    );
    await watchFading(page);
    await page.goto(new URL('mod/', url).href);
    return page;
  };

  const SPIN = ['◐', '◓', '◑', '◒'];

  /**
   * A row whose agent is at work shows the robot and a dot that spins in the suggestion colour, as the mod's row does
   * for a live agent (#2123). The loop marks that row as working only while its agent's process lives.
   */
  test('The review site shows an agent at work on its row with the robot and a spinning dot', async () => {
    const page = await openSite();
    const row = page.locator('.mod-pane .issue-row[data-number="5"]');
    await row.waitFor({ timeout: WAIT_MS });
    expect(await row.locator('.emoji').textContent()).toBe('🤖');
    const dot = row.locator('.dot');
    expect(await dot.getAttribute('class')).toContain('tone-suggestion');
    const first = (await dot.textContent()) ?? '';
    expect(SPIN).toContain(first);
    await expect
      .poll(() => dot.textContent(), { timeout: WAIT_MS })
      .not.toBe(first);
    expect(SPIN).toContain(await dot.textContent());
    expect(
      await page
        .locator('.mod-pane .issue-row[data-number="6"] .dot')
        .textContent(),
    ).toBe('◯');
  }, 60_000);

  /**
   * The rows follow the session's live agents, not the loop's working mark, as the mod's rows do (#2144). A row tf marks
   * working with no live agent of the session shows tf's yellow dot and a still dot. A pull request's agent in an issue's
   * worktree spins that row's dot and keeps its emoji, and an issue agent shows the robot even where tf asks Kevin.
   */
  test('The review site marks each row from the live agents, as the mod does', async () => {
    const asking = {
      ...SNAPSHOT,
      issues: [
        ...SNAPSHOT.issues,
        {
          number: 16,
          title: 'Asks Kevin',
          state: 'open',
          status: 'NEEDS_KEVIN',
        },
      ],
    };
    const live = [
      { description: 'pr issue-8', cwd: '/repo/.worktrees/issue-8' },
      { description: 'issue #16', cwd: '/repo/.worktrees/issue-16' },
    ];
    const page = await openSite([asking], live);
    const row = (number: number) =>
      page.locator(`.mod-pane .issue-row[data-number="${number}"]`);
    await row(16).waitFor({ timeout: WAIT_MS });
    expect(await row(5).locator('.emoji').textContent()).toBe('🟡');
    expect(await row(5).locator('.dot').textContent()).toBe('●');
    expect(await row(5).locator('.dot').getAttribute('data-spin')).toBeNull();
    expect(await row(8).locator('.emoji').textContent()).toBe('❌');
    expect(SPIN).toContain(await row(8).locator('.dot').textContent());
    expect(await row(8).locator('.dot').getAttribute('class')).toContain(
      'tone-suggestion',
    );
    expect(await row(16).locator('.emoji').textContent()).toBe('🤖');
    expect(SPIN).toContain(await row(16).locator('.dot').textContent());
  }, 60_000);
});
