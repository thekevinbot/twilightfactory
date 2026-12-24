/**
 * How long a new review server's first visitor waits. The site's first load once waited on compiling each file
 * (#2884), and the files tab boots all of VS Code, which Kevin gave a second (#2556), or almost nothing once the page
 * has loaded it in the background (#2557).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright-core';
import { beforeAll, describe, expect, test } from 'vitest';
import { browser } from '../../utils/browser.ts';
import { tfStatus } from '../../utils/loop.ts';
import { mainRun, storedIssue } from '../../utils/store.ts';
import { git } from '../../utils/train-git.ts';
import { sharedLoop } from '../../utils/warm-loop.ts';
import { serveWebPane } from '../../utils/web-pane.ts';

const HOOK_MS = 60_000;
const SLACK_MS = 100;
const CLICK_MS = 1000;
const PRELOADED_MS = 200;
// The page has settled once it has fetched no file for this long, which is past the second it waits to load VS Code. It
// reads the pane from the API every three seconds, for good.
const QUIET_MS = 3000;
const FOLDER = '.explorer-folders-view [role="treeitem"][aria-label="docs"]';
const repo = 'acme/widgets';

const tf = sharedLoop(repo, async ({ cwd, env, seed }) => {
  for (const file of ['README.md', 'src/main.ts', 'docs/guide.md']) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), `${file}\n`);
  }
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'files');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const head = git(cwd, 'rev-parse', 'HEAD');
  await seed({
    'main.json': { branch: 'main', sha: head },
    'runs/1.json': mainRun(1, head),
    'issues/91.json': storedIssue(repo, 91),
  });
  await tfStatus(cwd, env, 15_000);
});

// A page in a context of its own, so no visit reads another's cache, on a server from serveWebPane.
const visiting = async <Result>(visit: (page: Page) => Promise<Result>) => {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
  });
  try {
    return await visit(await context.newPage());
  } finally {
    await context.close();
  }
};

/** The number is the server's own: how long it took to start answering each file of the page, summed. */
describe('The first page load on a new review server', () => {
  let first = 0;
  let second = 0;
  beforeAll(async () => {
    const { cwd, env } = tf();
    const { url, stop } = await serveWebPane({ cwd, env });
    const load = () =>
      visiting(async page => {
        let total = 0;
        page.on('requestfinished', request => {
          const { requestStart, responseStart } = request.timing();
          if (!request.url().includes('/api/') && requestStart >= 0) {
            total += Math.max(0, responseStart - requestStart);
          }
        });
        await page.goto(new URL('mod/', url).href);
        await page
          .locator('.mod-pane .issue-row')
          .filter({ hasText: '91' })
          .waitFor();
        return total;
      });
    first = await load();
    second = await load();
    await stop();
  }, HOOK_MS);

  /** The second varies by a few tens of ms. Compiling cost hundreds (#2884). */
  test(`waits on the server at most ${SLACK_MS} ms more than the next`, () => {
    expect(second).toBeGreaterThan(0);
    expect(first).toBeLessThan(second + SLACK_MS);
  });
});

/** Only a row of VS Code's own folder tree counts, not a list shown before it (#2556). */
describe('The files tab', () => {
  let url = '';
  beforeAll(async () => {
    const { cwd, env } = tf();
    const site = await serveWebPane({ cwd, env });
    ({ url } = site);
    return site.stop;
  }, HOOK_MS);

  // Ms on the page's own clock from a click on the tab to the first frame with the folder tree.
  const clicked = async (page: Page) => {
    await page.evaluate(() => {
      document.addEventListener(
        'click',
        () => Object.assign(globalThis, { clicked: performance.now() }),
        { capture: true, once: true },
      );
    });
    await page.getByRole('link', { name: 'files' }).click();
    const ms = await page.waitForFunction(
      selector =>
        document.querySelector(selector)?.checkVisibility() &&
        performance.now() -
          (globalThis as unknown as { clicked: number }).clicked,
      FOLDER,
      { polling: 'raf' },
    );
    return Math.round((await ms.jsonValue()) as number);
  };

  /** Kevin's first click on a fresh server is the one he waits on. */
  describe('clicked at once', () => {
    let ms = 0;
    beforeAll(async () => {
      ms = await visiting(async page => {
        await page.goto(url);
        return clicked(page);
      });
    }, HOOK_MS);

    /** All of VS Code loads in this time. */
    test(`shows VS Code's folder tree within ${CLICK_MS} ms`, () => {
      expect(ms).toBeLessThan(CLICK_MS);
    });
  });

  /** Kevin: "load the rest of the page then begin loading it in the background" (#2557). */
  describe('clicked once the page has settled', () => {
    let ms = 0;
    beforeAll(async () => {
      ms = await visiting(async page => {
        let fetched = Date.now();
        page.on('request', request => {
          if (!request.url().includes('/api/')) {
            fetched = Date.now();
          }
        });
        await page.goto(url);
        while (Date.now() - fetched < QUIET_MS) {
          await sleep(100);
        }
        return clicked(page);
      });
    }, HOOK_MS);

    /** VS Code is there already, so only showing it is left. */
    test(`shows VS Code's folder tree within ${PRELOADED_MS} ms`, () => {
      expect(ms).toBeLessThan(PRELOADED_MS);
    });
  });
});
