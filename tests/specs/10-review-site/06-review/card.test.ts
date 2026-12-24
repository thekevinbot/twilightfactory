/**
 * A review card says what Kevin is judging before anything else. He said of an early one: "This is a mess... I really
 * can't make heads or tails of it" (#2586), and of a later one: "This is still too busy. What am I reviewing?" (#2924).
 */
import type { Locator, Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { commit } from '../../../utils/delivery.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import {
  cardOf,
  landFlags,
  openedReview,
  openReview,
} from '../../../utils/review-tab.ts';
import { git } from '../../../utils/train-git.ts';

const GITHUB = 'https://github.com/acme/widgets';
const TITLE =
  'Send a culprit back to its agent with the failing tests and their messages from the run';
const ATTACHMENT = 'https://github.com/user-attachments/assets/0f5e-before';
const LABELED = [
  'Changed: A fork now lands on its own.',
  'Why: Trains cannot merge forks.',
  'Risk: A **broken** fork could land untested.',
  'Check: That a fork lands on its own.',
].join('\n');
// One transparent pixel.
const PNG = Buffer.from(
  // biome-ignore lint/security/noSecrets: an image's bytes, not a secret.
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const URGENT = 'changes a state machine or stored state';

let flagged = '';
const site = reviewSite(
  {
    'pull-requests/77.json': {
      number: 77,
      title: TITLE,
      body: `Shows the **stored body**.\n\n![before](${ATTACHMENT})\n![after](after.png)\n`,
      state: 'merged',
      url: `${GITHUB}/pull/77`,
      createdAt: '2026-12-07T00:00:00Z',
    },
  },
  {
    prepare: cwd => {
      git(cwd, 'checkout', '-q', '-b', 'issue-70');
      flagged = commit(cwd, 'src/a.ts', 'a\n', 'Fix the <pane> & more');
      git(cwd, 'checkout', '-q', 'main');
      const merge = `Merge pull request #77 from acme/issue-70\n\n${TITLE}`;
      git(cwd, 'merge', '-q', '--no-ff', '-m', merge, 'issue-70');
      const made = { commit: flagged, source: 'issue #70' };
      landFlags(cwd, {
        labeled: { ...made, level: 0, comment: LABELED },
        plain: {
          ...made,
          level: 2,
          comment: 'A **guess** made alone.',
          images: { 'after.png': PNG },
        },
        commit: { ...made, target: 'commit', level: 1, comment: 'One commit.' },
        file: {
          ...made,
          target: 'file',
          file: 'src/a.ts',
          line: 1,
          level: 3,
          source: 'pr #60',
          comment: 'A shortcut.',
        },
        read: { ...made, level: 4, comment: 'Seen.', reviewed: true },
      });
    },
  },
);

const topOf = async (each: Locator) =>
  (await each.boundingBox())?.y ?? Number.NaN;
const hrefs = (page: Page) =>
  cardOf(page)
    .locator('a')
    .evaluateAll(all => all.map(each => each.getAttribute('href')));

/** Every newer flag comes in four labeled parts (#2593), from a pull request main has merged. */
describe('A flag in labeled parts', () => {
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url, 'labeled');
    await cardOf(page).getByText('Pull request body').waitFor();
  }, 60_000);

  /** What to check sits right under what changed, as those two are what Kevin acts on (#2924). */
  test('Leads with what changed and what to check, then why, the risk and the buttons', async () => {
    const card = cardOf(page);
    const tops = await Promise.all(
      [
        card.getByRole('heading', { name: 'A fork now lands on its own.' }),
        card.getByText('That a fork lands on its own.'),
        card.getByText('Trains cannot merge forks.'),
        card.getByText('fork could land untested.'),
        card.getByRole('button', { name: 'Mark reviewed' }),
        card.getByText('Evidence: the diff'),
      ].map(topOf),
    );
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
    expect(new Set(tops).size).toBe(tops.length);
    expect(await card.getByRole('heading').allTextContents()).toEqual(
      expect.arrayContaining(['Check', 'Why', 'Risk']),
    );
    await card.locator('strong').getByText('broken').waitFor();
  });

  /** The title once stood on the card twice, over a level label that didn't fit the flag (#2924). */
  test('Shows the title once, and folds away the level, the diff and the pull request', async () => {
    const card = cardOf(page);
    expect(await card.getByText(TITLE).filter({ visible: true }).count()).toBe(
      1,
    );
    expect(await card.getByText(URGENT).isVisible()).toBe(false);
    expect(await card.getByText('Show the full diff').isVisible()).toBe(false);
    expect(await card.getByText('stored body').isVisible()).toBe(false);
    await card.getByText('Level, filed and commit').click();
    await card.getByText(URGENT).waitFor();
    await card.getByText('filed 2026-12-07 11:30').waitFor();
  });

  /** Kevin reads on his phone too, where the row once cut off the pull request's name at its end (#2588). */
  test('On a narrow screen its line of links wraps, and none of it is cut off', async () => {
    await page.setViewportSize({ width: 420, height: 900 });
    const fit = await cardOf(page)
      .locator('header')
      .evaluate(header => ({
        cut: header.scrollWidth > header.clientWidth,
        right: Math.max(
          ...[...header.querySelectorAll('*')].map(
            each => each.getBoundingClientRect().right,
          ),
        ),
      }));
    expect(fit.cut).toBe(false);
    expect(fit.right).toBeLessThanOrEqual(420);
  });
});

/** Each of these flags names something else, and Kevin opens it on GitHub from the card (#1503). */
describe("A card's links", () => {
  /** It came from an issue's branch. */
  describe('On a pull request flag', () => {
    const page = openedReview(() => site().url, 'plain');

    /** The number and title come from the merge that brought the commit into main. No bare hash shows, as it told him nothing (#2588). */
    test('A pull request flag names the issue it came from and its pull request', async () => {
      const line = cardOf(page()).locator('header');
      expect((await line.textContent())?.replaceAll(/\s+/g, ' ').trim()).toBe(
        `L2 · from issue #70 · #77 ${TITLE}`,
      );
      expect(await hrefs(page())).toEqual(
        expect.arrayContaining([
          `${GITHUB}/issues/70`,
          `${GITHUB}/pull/77`,
          `${GITHUB}/commit/${flagged}`,
        ]),
      );
    });
  });

  /** It is about one commit. */
  describe('On a commit flag', () => {
    const page = openedReview(() => site().url, 'commit');

    /** A commit's subject is shown as written, so text that looks like markup can't change the page (#1503). */
    test('A commit flag names the commit by its subject', async () => {
      const link = cardOf(page())
        .locator('header')
        .getByRole('link', { name: 'Fix the <pane> & more' });
      expect(await link.getAttribute('href')).toBe(
        `${GITHUB}/commit/${flagged}`,
      );
    });
  });

  /** It is about one line of a file. */
  describe('On a file flag', () => {
    const page = openedReview(() => site().url, 'file');

    /** The link opens the file at the flagged commit and line, so it stays right as the file changes (#1503). */
    test('A file flag names the file and line, and the pull request it came from', async () => {
      const line = cardOf(page()).locator('header');
      expect(
        await line
          .getByRole('link', { name: 'src/a.ts:1' })
          .getAttribute('href'),
      ).toBe(`${GITHUB}/blob/${flagged}/src/a.ts#L1`);
      expect(
        await line.getByRole('link', { name: 'pr #60' }).getAttribute('href'),
      ).toBe(`${GITHUB}/pull/60`);
    });
  });
});

/** Older flags are one plain comment, and every flag may bring pictures. */
describe('A flag from before the labels', () => {
  let page: Page;
  beforeEach(async () => {
    page = await openReview(site().url, 'plain');
    await cardOf(page).getByText('Pull request body').waitFor();
  }, 60_000);

  /** With no part to lead with, the pull request's title says what the card is about (#2586). */
  test('Is headed by the title of its pull request, over the comment as markdown', async () => {
    const card = cardOf(page);
    await card.getByRole('heading', { name: TITLE }).waitFor();
    await card.locator('strong').getByText('guess').waitFor();
  });

  /** The images sit in the flag's own folder, served beside it (#1445). */
  test('Its images are drawn on the card', async () => {
    const image = cardOf(page).locator('.images img');
    await expect
      .poll(() =>
        image.evaluate(each => (each as HTMLImageElement).naturalWidth),
      )
      .toBe(1);
  });

  /** Opening a card once read GitHub each time, so the body now comes from the copy tf keeps (#1507, #3276). */
  test("Unfolds its pull request's body with its images, and reads nothing from GitHub", async () => {
    const card = cardOf(page);
    await card.getByText('Pull request body').click();
    await card.getByText('stored body').waitFor();
    expect(
      await card
        .locator('.pull-request img')
        .evaluateAll(all => all.map(each => each.getAttribute('src'))),
    ).toEqual([ATTACHMENT, '/api/reviews/plain/after.png']);
    const asked = (await site().github.requests()).filter(({ absoluteUrl }) =>
      /\/pulls\/77\b/.test(absoluteUrl),
    );
    expect(asked).toEqual([]);
  });
});
