/**
 * Marking a flag reviewed, or filing an issue from it. Kevin reads flags wherever the site is open, so a mark has to
 * reach main by itself, through a pull request, without touching the checkout tf runs from (#1446, #1460).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { autoMerged } from '../../../utils/delivery.ts';
import { given } from '../../../utils/given.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import {
  cardOf,
  type Flag,
  landFlags,
  openReview,
} from '../../../utils/review-tab.ts';
import { git } from '../../../utils/train-git.ts';

const FLAGS: Record<string, Flag> = {
  one: { level: 0, comment: 'The first.', source: 'issue #10' },
  two: { level: 1, comment: 'The second.', source: 'issue #10' },
  three: { level: 2, comment: 'The third.', source: 'issue #20' },
};
const PENDING = 'marked reviewed; its PR merges into main';

// The checkout pushes to `origin` on disk, while its origin is still named as GitHub's.
const pushingTo = (cwd: string, origin: string) => {
  git(
    cwd,
    'config',
    `url.${origin}.pushInsteadOf`,
    'https://github.com/acme/widgets.git',
  );
  git(
    cwd,
    'config',
    'remote.origin.fetch',
    '+refs/heads/*:refs/remotes/origin/*',
  );
};

const flagged = () =>
  reviewSite(
    {},
    {
      prepare: cwd => {
        const origin = mkdtempSync(path.join(tmpdir(), 'tf-origin-'));
        git(origin, 'init', '-q', '--bare', '-b', 'main');
        pushingTo(cwd, origin);
        landFlags(cwd, FLAGS);
      },
    },
  );
type Site = ReturnType<ReturnType<typeof reviewSite>>;

const press = (page: Page, name: string) =>
  cardOf(page).getByRole('button', { name, exact: true }).click();
const shows = (page: Page, text: string) =>
  cardOf(page).getByText(text).waitFor();
const sent = async ({ github }: Site, route: string) =>
  (await github.requests())
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' &&
        absoluteUrl.endsWith(`/repos/acme/widgets${route}`),
    )
    .map(({ body }) => JSON.parse(body));
// The flags marked on the branch tf pushed, by name.
const marked = ({ cwd }: Site) =>
  git(
    cwd,
    'grep',
    '-l',
    '^\\[reviewed\\]',
    'refs/remotes/origin/review-marks',
    '--',
    '.tf/review',
  )
    .split('\n')
    .map(file => path.basename(path.dirname(file)));

/** The first flag is marked, and its card has given way to the second's. */
describe('Marking flags one by one', () => {
  const site = flagged();
  const opened = given(async () => {
    const page = await openReview(site().url);
    await press(page, 'Mark reviewed');
    await shows(page, 'The second.');
    return page;
  });

  /** Each mark once opened a pull request of its own, dozens for one sitting (#2592). */
  test('The next mark moves on too, and both ride one pull request that merges by itself', async () => {
    const page = opened();
    await press(page, 'Mark reviewed');
    await shows(page, 'The third.');
    expect(marked(site()).toSorted()).toEqual(['one', 'two']);
    expect(await sent(site(), '/pulls')).toEqual([
      expect.objectContaining({ head: 'review-marks', base: 'main' }),
    ]);
    expect(autoMerged(await site().github.requests())).toBe(true);
    // The checkout tf runs from is as it was.
    expect(git(site().cwd, 'status', '--porcelain', '--', '.tf')).toBe('');
    expect(git(site().cwd, 'log', '-1', '--format=%s')).toBe('flags');
    await page.goto(`${site().url}#one`);
    await shows(page, PENDING);
  });
});

/** A pull request's flags are often read in one go. */
describe('Marking a whole pull request', () => {
  const site = flagged();
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
  }, 60_000);

  /** One press marks every flag from the same issue, and leaves the others (#2592). */
  test('Marks each of its flags in one commit, and no other', async () => {
    await press(page, 'Mark all on this pull request reviewed');
    await shows(page, 'The third.');
    expect(marked(site()).toSorted()).toEqual(['one', 'two']);
    expect(
      git(
        site().cwd,
        'rev-list',
        '--count',
        'origin/main..refs/remotes/origin/review-marks',
      ),
    ).toBe('1');
    // The third is alone on its pull request, so it has no such button.
    expect(
      await cardOf(page).getByRole('button', { name: 'Mark all' }).count(),
    ).toBe(0);
  });
});

/** The push fails when origin can't be reached. */
describe('A mark that fails', () => {
  const site = reviewSite(
    {},
    {
      prepare: cwd => {
        pushingTo(cwd, '/nowhere/widgets.git');
        landFlags(cwd, FLAGS);
      },
    },
  );
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
  }, 60_000);

  /** It once failed without a word, and the flag looked read (#2251). */
  test('Says so, and leaves the flag to be marked again', async () => {
    await press(page, 'Mark reviewed');
    await page.getByRole('alert').getByText('Mark reviewed').waitFor();
    await shows(page, 'The first.');
    expect(await cardOf(page).getByText(PENDING).count()).toBe(0);
    expect(
      await cardOf(page)
        .getByRole('button', { name: 'Mark reviewed', exact: true })
        .isEnabled(),
    ).toBe(true);
  });
});

/** A flag Kevin disagrees with becomes an issue, in his words. */
describe('File an issue', () => {
  const site = flagged();
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url);
    await press(page, 'File an issue');
  }, 60_000);
  const box = () => page.getByRole('textbox', { name: 'What should change' });

  /** The button once filed an issue at a touch, with nothing in it but the flag (#2609). */
  test('Files nothing on Escape, on Cancel, or with nothing typed', async () => {
    await box().fill('Not this.');
    await page.keyboard.press('Escape');
    await box().waitFor({ state: 'detached' });
    await press(page, 'File an issue');
    await press(page, 'Cancel');
    await box().waitFor({ state: 'detached' });
    await press(page, 'File an issue');
    await press(page, 'Submit');
    await box().waitFor();
    expect(await sent(site(), '/issues')).toEqual([]);
  });

  /** The page stops an empty one itself, but its server can be asked by anything on the box (#2609). */
  test('The site refuses one with only blanks in it', async () => {
    const answer = await fetch(new URL('/api/reviews/one/issue', site().url), {
      method: 'POST',
      body: JSON.stringify({ text: '  ' }),
    });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toEqual({
      hash: 'one',
      error: 'say what should change',
    });
    expect(await sent(site(), '/issues')).toEqual([]);
  });

  /** An agent acts on the issue, so what Kevin wants comes first and the flag is quoted for its context (#2591, #2609). */
  test('Files one issue led by what Kevin typed, quoting the flag, and marks it reviewed', async () => {
    await box().fill('Ask before landing a fork.');
    await press(page, 'Submit');
    await shows(page, PENDING);
    const filed = await sent(site(), '/issues');
    expect(filed).toHaveLength(1);
    expect(filed[0].body).toMatch(
      /^Ask before landing a fork\.[\s\S]*> The first\./,
    );
    expect(filed[0].body).toContain('one');
    expect(marked(site())).toEqual(['one']);
  });
});

/** GitHub can refuse the issue, as when its text breaks a rule there. */
describe('An issue GitHub refuses', () => {
  const site = flagged();
  let page: Page;
  beforeEach(async () => {
    await site().github.refuseIssues();
    page = await openReview(site().url);
    await press(page, 'File an issue');
  }, 60_000);

  /** What Kevin typed is the only copy of it, so it stays in the box for another try (#2609). */
  test('Says so, and keeps what was typed to be sent again', async () => {
    const box = page.getByRole('textbox', { name: 'What should change' });
    await box.fill('Ask before landing a fork.');
    await press(page, 'Submit');
    await page.getByRole('alert').getByText('File an issue failed').waitFor();
    expect(await box.inputValue()).toBe('Ask before landing a fork.');
    expect(
      await cardOf(page)
        .getByRole('button', { name: 'Submit', exact: true })
        .isEnabled(),
    ).toBe(true);
    expect(await cardOf(page).getByText(PENDING).count()).toBe(0);
  });
});
