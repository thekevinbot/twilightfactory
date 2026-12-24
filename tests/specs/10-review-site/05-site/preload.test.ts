/**
 * The files tab boots all of VS Code, so the page loads it in the background once the rest is there, and Kevin's click
 * finds it ready (#2557).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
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
    const { page } = await openPage(new URL('mod/', site().url).href, tab =>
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
