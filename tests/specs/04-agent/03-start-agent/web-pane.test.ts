/**
 * The review site's start button on an issue, seen through the web pane's `mod` tab (#2144, #2182). The loop answers a
 * start press once it adds `claim`; the mod's spawn runs later and may refuse it, writing the kind to the agent's state
 * file. The pane then shows the mod's label for that kind, never the refusal's text (#835, #2395). Issue #6 comes from
 * the sync's store (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { calm, openPage } from '../../../utils/browser.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { git } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';

let page: Page;
let pane: Locator;
let worktree: string;
const stops: (() => unknown)[] = [];

beforeAll(async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  stops.push(() => github.stop());
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/6.json': {
      number: 6,
      title: 'Nobody yet',
      body: '',
      state: 'open',
      labels: [],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/6`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  worktree = path.join(cwd, '.worktrees/issue-6');
  git(cwd, 'worktree', 'add', '-q', worktree, '-b', 'issue-6');
  const loop = await runLoop(cwd, github.env);
  stops.push(() => loop.stop());
  const site = await serveWebPane({ cwd, env: loop.env });
  stops.push(() => site.stop());
  ({ page } = await openPage(new URL('mod/', site.url).href));
  pane = page.locator('section.pane[aria-label="tf"] .mod-pane');
  // A click on the row opens it, as Enter does (#2647).
  await pane.locator('.issue-row[data-number="6"] .title').click();
  await pane.locator('.issue-view [data-start]').waitFor();
  await calm(page);
}, 60_000);

afterAll(async () => {
  for (const stop of stops.reverse()) {
    await stop();
  }
}, 60_000);

/** The open issue's start button asks the loop. */
test('A start the mod refuses after the loop accepted it shows the mod label for its kind', async () => {
  await pane.locator('.issue-view [data-start]').click({ timeout: timeLeft() });
  const stateFile = path.join(worktree, '.state/agent/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(
    stateFile,
    JSON.stringify({
      state: 'not-started',
      tries: 0,
      refusal: { kind: 'hook-refused', text: 'boom from the hook' },
    }),
  );
  const failure = pane.locator('.issue-view .start-failure');
  await expect
    .poll(
      () =>
        failure
          .count()
          .then(count => (count ? failure.textContent() : undefined)),
      { timeout: timeLeft(), interval: 10 },
    )
    .toBe('tf: no agent on #6: a hook or permission rule refused it');
  expect(await page.content()).not.toContain('boom from the hook');
});
