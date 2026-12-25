/**
 * An issue blocked by an open issue waits by design, and its row in the pane says so with an emoji of its own, so it no
 * longer looks like one waiting for pickup (#2165). GitHub's blocked-by links are the source, read from the sync's store
 * (#3396). Seen through the review site's copy of the pane, which draws rows with the mod's own look (#2370).
 */
import type { Page } from 'playwright-core';
import { beforeAll, describe, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { SOON_MS } from '../../../utils/until.ts';

const repo = 'acme/widgets';

const issue = (number: number, more: Record<string, unknown> = {}) => ({
  number,
  title: `title ${number}`,
  body: '',
  state: 'open',
  labels: [],
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
  ...more,
});

let page: Page;
beforeAll(async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/1.json': issue(1),
    'issues/2.json': issue(2, { blockedBy: 1, blockers: [1] }),
  });
  const loop = await runLoop(cwd, github.env);
  const site = await serveWebPane({ cwd, env: loop.env });
  ({ page } = await openPage(new URL('mod/', site.url).href));
  await page.locator('.issue-row[data-number="2"]').waitFor();
  page.setDefaultTimeout(SOON_MS);
  return async () => {
    site.stop();
    loop.stop();
    await github.stop();
  };
}, 60_000);

/** The pane's rows carry whether an open issue still blocks each one. */
describe('A blocked issue in the pane', () => {
  /** The lead column shows the blocked emoji, beside the empty dot of an issue no agent has started. */
  test('Its row shows the blocked emoji', async () => {
    const cell = (number: number, name: 'emoji' | 'dot') =>
      page.locator(`.mod-pane .issue-row[data-number="${number}"] .${name}`);
    await cell(2, 'emoji').getByText('🚧').waitFor();
    expect(await cell(2, 'dot').textContent()).toBe('◯');
    expect(await cell(1, 'emoji').textContent()).toBe('');
  });
});
