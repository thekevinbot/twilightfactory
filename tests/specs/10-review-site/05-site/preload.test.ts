/**
 * The files tab boots all of VS Code, so the page loads it in the background once the rest is there, and Kevin's click
 * finds it ready (#2557).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const LOAD_MS = 10_000;

const site = reviewSite(
  {},
  {
    config: '\n[review.server]\nport = 0\n',
    prepare: cwd => {
      writeFileSync(path.join(cwd, 'README.md'), 'Top readme.\n');
      git(cwd, 'add', 'README.md');
      git(cwd, 'commit', '-q', '-m', 'files');
      git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    },
  },
);

/**
 * The page asks the browser to say when it is idle. Chromium sometimes never does, even on a quiet page, unless the
 * page also says how long it will wait. This browser never does.
 */
describe('In a browser that never says it is idle', () => {
  let loaded = false;
  beforeEach(async () => {
    const { page } = await openPage(
      new URL('mod/', site().url).href,
      tab =>
        tab.addInitScript(() => {
          globalThis.requestIdleCallback = (ran, { timeout } = {}) =>
            timeout === undefined
              ? 0
              : Number(
                  setTimeout(
                    () => ran({ didTimeout: true, timeRemaining: () => 0 }),
                    timeout,
                  ),
                );
        }),
      { untouched: true },
    );
    loaded = await until(
      async () =>
        (await page
          .locator('.explorer-folders-view [role="treeitem"]')
          .count()) > 0,
      LOAD_MS,
    );
  }, 60_000);

  /** About one load in ten never started VS Code, and the click then waited on all of it (#2557). */
  test('VS Code still loads before the files tab is opened', () => {
    expect(loaded).toBe(true);
  });
});

/**
 * Starting VS Code takes the page's one thread for up to two seconds on a busy machine, and a click in that time waits
 * for it. The page's clock is the test's, so the seconds pass at once.
 */
describe('While the page is in use', () => {
  let page: Page;
  let asked = 0;
  let release: (() => void) | undefined;
  beforeEach(async () => {
    asked = 0;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    ({ page } = await openPage(
      new URL('mod/', site().url).href,
      async tab => {
        await tab.clock.install();
        await tab.route('**/workbench/files.js', route => {
          asked += 1;
          return route.abort();
        });
        await tab.route('**/api/pane*', async route => {
          await held;
          await route.continue();
        });
      },
      { untouched: true },
    ));
  }, 60_000);

  // Lets the page's clock run, then waits for an answer the page asks for after anything it asked for in that time.
  const pass = async (ms: number) => {
    await page.clock.runFor(ms);
    await page.evaluate(() => fetch('/api/version').then(() => undefined));
  };
  const shown = async () => {
    const read = page.waitForResponse('**/api/pane*');
    release?.();
    await (await read).finished();
  };

  /** On a slow machine the pane took over a second to show, so VS Code started just as Kevin could first click (#3396). */
  test('VS Code waits for the open pane to show its content', async () => {
    await pass(5000);
    expect(asked).toBe(0);
    await shown();
    await pass(3000);
    expect(asked).toBe(1);
  });

  /** Someone clicking and typing is not slowed by a tab they haven't opened (#3396). */
  test('VS Code waits until nobody has touched the page for a second', async () => {
    await shown();
    await page.keyboard.press('Shift');
    await pass(800);
    await page.keyboard.press('Shift');
    await pass(800);
    await page.mouse.click(1, 1);
    await pass(800);
    expect(asked).toBe(0);
    await pass(3000);
    expect(asked).toBe(1);
  });
});
