import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeAll, beforeEach } from 'vitest';
import { openPage } from './browser.ts';
import { chatSession } from './chat-session.ts';
import { repo } from './claude-pool.ts';
import { until } from './delivery.ts';
import { idleGitHub } from './github.ts';
import { runLoop } from './loop.ts';
import { checkout } from './repo.ts';
import { mainRun, seedStore } from './store.ts';
import { serveWebPane } from './web-pane.ts';
import { whenDone } from './when-done.ts';

// Inside a test's second, so a wait that fails says what it waited for.
const SOON_MS = 800;

interface Options {
  // The checkout's .twilightfactory.toml.
  config?: string;
  // tf's own settings, such as how long a closed row stays.
  env?: Record<string, string>;
  // Changes the checkout before the loop starts, and answers its new head if it committed.
  prepare?: (cwd: string) => string | undefined;
}

const boot = async (
  files: Record<string, unknown>,
  { config, env = {}, prepare }: Options,
) => {
  const made = await checkout(repo);
  const { cwd } = made;
  if (config) {
    await appendFile(path.join(cwd, '.twilightfactory.toml'), config);
  }
  const sha = prepare?.(cwd) ?? made.sha;
  const github = await idleGitHub(repo, sha);
  whenDone(github.stop);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    ...files,
  });
  const loop = await runLoop(cwd, { ...github.env, ...env });
  whenDone(loop.stop);
  const { url, stop } = await serveWebPane({ cwd, env: loop.env });
  whenDone(stop);
  const session = chatSession(cwd, loop.env);
  await until(
    async () =>
      (await fetch(new URL('api/pane', url)).catch(() => undefined))?.ok ===
      true,
    20_000,
  );
  return {
    cwd,
    sha,
    github,
    loop,
    session,
    url,
    // Changes the store, as the sync does while the tab is open.
    seed: (changed: Record<string, unknown>) => seedStore(cwd, changed),
  };
};

export const rowOf = (page: Page, number: number) =>
  page.locator(`.mod-pane .issue-row[data-number="${number}"]`);

// The rows and buttons with the ring on them, by name.
export const ringed = (page: Page) =>
  page
    .locator('.status-bar .ringed, .mod-pane .ringed')
    .evaluateAll(all => all.map(each => each.getAttribute('data-ring')));

export const rowNumbers = (page: Page) =>
  page
    .locator('.mod-pane .issue-row')
    .evaluateAll(all => all.map(row => Number(row.dataset.number)));

// The review site's mod tab beside tf's loop and a Claude Code session, one set for every test in the file or describe
// that calls it. Each test gets a page of its own, open once `ready` is drawn.
export const modTab = (
  files: Record<string, unknown>,
  ready: string,
  options: Options = {},
) => {
  let booted: Awaited<ReturnType<typeof boot>> | undefined;
  let page: Page | undefined;
  beforeAll(async () => {
    booted = await boot(files, options);
  }, 60_000);
  beforeEach(async () => {
    ({ page } = await openPage(new URL('mod/', booted?.url).href));
    await page.locator(ready).waitFor({ timeout: 20_000 });
    page.setDefaultTimeout(SOON_MS);
  }, 60_000);
  return () => {
    if (!(booted && page)) {
      throw new Error('the mod tab is not open');
    }
    return { ...booted, page };
  };
};
