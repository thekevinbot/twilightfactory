/** The release button on the review site's copy of the status row, which cuts a release as the pane's does (#2252). */
import type { Dialog, Page } from 'playwright-core';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { openPage, ready } from '../../../utils/browser.ts';
import { repo } from '../../../utils/claude.ts';
import { admin, idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

const TAG = 'v2026.11.01-aaaaaaa';

// GitHub takes a moment to cut a release, so the button's busy label can be seen.
const slowRelease = (token: string) =>
  admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 1,
      metadata: { token },
      request: {
        method: 'POST',
        urlPath: `/repos/${repo}/releases`,
        headers: { Authorization: { contains: token } },
      },
      response: {
        status: 201,
        fixedDelayMilliseconds: 300,
        jsonBody: { id: 2, html_url: `https://github.com/${repo}/releases/2` },
        headers: { 'content-type': 'application/json' },
      },
    }),
  });

/** Main's head passed its tests and is 3 commits past the newest release, so the site's status row offers one. */
describe("The review site's release button", () => {
  let site: string;
  let head: string;
  let cut: () => Promise<string[]>;
  let page: Page;

  beforeAll(async () => {
    const { cwd, sha } = await checkout(repo);
    const github = await idleGitHub(repo, sha);
    await slowRelease(github.token);
    await seedStore(cwd, {
      'main.json': { branch: 'main', sha },
      'runs/1.json': mainRun(1, sha),
      [`statuses/${sha}.json`]: { sha, statuses: [] },
      'releases/releases.json': [
        {
          id: 1,
          tag: TAG,
          name: TAG,
          target: 'main',
          url: `https://github.com/${repo}/releases/1`,
          draft: false,
          prerelease: false,
          createdAt: '2026-11-01T00:00:00Z',
          publishedAt: '2026-11-01T00:00:00Z',
        },
      ],
      'release-since.json': {
        tag: TAG,
        sha,
        commits: 3,
        files: ['src/index.ts'],
      },
    });
    const loop = await runLoop(cwd, github.env);
    const web = await serveWebPane({ cwd, env: loop.env });
    site = new URL('mod/', web.url).href;
    head = sha;
    cut = async () =>
      (await github.requests())
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && absoluteUrl.endsWith('/releases'),
        )
        .map(({ body }) => JSON.parse(body).target_commitish);
    return async () => {
      web.stop();
      loop.stop();
      await github.stop();
    };
  }, 60_000);
  beforeEach(async () => {
    ({ page } = await openPage(site));
    await ready(page, page.getByRole('button', { name: 'release due' }));
  }, 60_000);

  /** It stands out from the plain "release" it reads as when nothing is due, as it does in the terminal (#2156). */
  test('It is bold while a release is due', async () => {
    const weight = await page
      .getByText('release due', { exact: true })
      .evaluate(label => getComputedStyle(label).fontWeight);
    expect(Number(weight)).toBeGreaterThanOrEqual(700);
  });

  /** A release can't be taken back, so the question comes first, and Cancel is a way out. */
  test('Cancel on its question cuts nothing', async () => {
    const before = await cut();
    page.once('dialog', (dialog: Dialog) => dialog.dismiss());
    const due = page.getByRole('button', { name: 'release due' });
    await due.click();
    expect(await due.isVisible()).toBe(true);
    expect(await cut()).toEqual(before);
  });

  /** The button drew but did nothing before (#2252). It reads "releasing…" while the loop works, so nobody clicks twice. */
  test("It asks as the pane does, and accepting cuts the release at main's head", async () => {
    const asked: string[] = [];
    page.once('dialog', async (dialog: Dialog) => {
      asked.push(dialog.message());
      await dialog.accept();
    });
    await page.getByRole('button', { name: 'release due' }).click();
    await page.getByRole('button', { name: 'releasing…' }).waitFor();
    const short = head.slice(0, 7);
    expect(asked).toEqual([
      expect.stringMatching(
        new RegExp(
          `^3 commits since ${TAG}\\. Release ${short} as v\\d{4}\\.\\d{2}\\.\\d{2}-${short}\\?$`,
        ),
      ),
    ]);
    await expect.poll(cut, { interval: 20 }).toEqual([head]);
  });
});
