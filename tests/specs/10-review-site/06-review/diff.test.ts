/**
 * The change a flag is about, folded under its card. Kevin opens it only when the comment isn't enough, so it starts at
 * the flagged lines and grows to the whole diff when he asks (#1446, #1927).
 */
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { given } from '../../../utils/given.ts';
import { reviewSite } from '../../../utils/mod-tab.ts';
import { landHistory } from '../../../utils/review-history.ts';
import { cardOf, openReview } from '../../../utils/review-tab.ts';
import { until } from '../../../utils/until.ts';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

const site = reviewSite(
  {
    'pull-requests/81.json': {
      number: 81,
      title: 'Rides a train',
      body: 'By train.',
      state: 'merged',
      url: 'https://github.com/acme/widgets/pull/81',
      createdAt: '2026-12-07T00:00:00Z',
    },
  },
  {
    prepare: landHistory,
  },
);

// A flag's card with its diff unfolded.
const open = async (hash: string) => {
  const page = await openReview(site().url, hash);
  await cardOf(page).getByText('Evidence: the diff').click();
  return page;
};

const diffOf = (page: Page, file: string) =>
  cardOf(page).locator('details.diff').filter({ hasText: file });
const files = (page: Page) =>
  cardOf(page).locator('details.diff summary code').allTextContents();
// A flag's card with every file of its diff.
const openFull = async (hash: string) => {
  const page = await open(hash);
  await cardOf(page).getByText('Show the full diff').click();
  await until(async () => (await files(page)).length > 0, 20_000);
  return page;
};
// The new side's line numbers on screen.
const numbers = (page: Page) =>
  diffOf(page, 'src/big.ts')
    .locator('tr')
    .evaluateAll(rows =>
      rows.flatMap(each => {
        const number = each.querySelectorAll('td.num')[1]?.textContent;
        return number ? [Number(number)] : [];
      }),
    );
const more = (page: Page, way: 'above' | 'below') =>
  cardOf(page).getByRole('button', { name: `show lines ${way}` });

/** A flag on one line of a file. */
describe("A file flag's diff", () => {
  let page: Page;
  beforeEach(async () => {
    page = await open('line');
    await diffOf(page, 'src/big.ts').waitFor();
  }, 60_000);

  /** The comment is about that line, so it reads right under it, as a review comment does on GitHub (#1446). */
  test('Shows only the lines round the flagged one, with the comment under it', async () => {
    expect(await files(page)).toEqual(['src/big.ts']);
    expect(await numbers(page)).toEqual(range(27, 34));
    const under = await cardOf(page)
      .locator('tr.flagged')
      .evaluate(each => each.nextElementSibling?.textContent);
    expect(under?.trim()).toBe('This line is a guess.');
  });

  /** Ten more lines at a time, and a button goes once there is nothing left on its side (#1446). */
  test('Grows by ten lines above or below, up to the ends of the file', async () => {
    await more(page, 'below').click();
    await expect.poll(() => numbers(page)).toEqual(range(27, 44));
    await more(page, 'below').click();
    await more(page, 'below').click();
    await expect.poll(() => numbers(page)).toEqual(range(27, 60));
    expect(await more(page, 'below').count()).toBe(0);
    await more(page, 'above').click();
    await expect.poll(() => numbers(page)).toEqual(range(17, 60));
  });

  /** Each kind of line has a colour of its own, or the flagged one is lost among the added (#1446). */
  test('Added, removed, unchanged and flagged lines each look different', async () => {
    const colors = await diffOf(page, 'src/big.ts').evaluate(diff =>
      ['tr.flagged', 'tr.add:not(.flagged)', 'tr.del', 'tr.ctx'].map(kind => {
        const row = diff.querySelector(kind);
        if (!row) {
          return null;
        }
        const { backgroundColor, boxShadow } = getComputedStyle(row);
        return `${backgroundColor} ${boxShadow}`;
      }),
    );
    expect(colors).not.toContain(null);
    expect(new Set(colors).size).toBe(4);
  });

  /** A long line once pushed the card wider than its column (#1936). */
  test('A long line scrolls inside the diff, and the page stays as wide as the screen', async () => {
    const width = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      screen: document.documentElement.clientWidth,
    }));
    expect(width.page).toBe(width.screen);
    const [inside, card] = await Promise.all([
      diffOf(page, 'src/big.ts').boundingBox(),
      cardOf(page).boundingBox(),
    ]);
    expect((inside?.x ?? 0) + (inside?.width ?? 0)).toBeLessThanOrEqual(
      (card?.x ?? 0) + (card?.width ?? 0),
    );
    const scrolls = await diffOf(page, 'src/big.ts').evaluate(diff =>
      [diff, ...diff.querySelectorAll('*')].some(
        each =>
          each.scrollWidth > each.clientWidth &&
          ['auto', 'scroll'].includes(getComputedStyle(each).overflowX),
      ),
    );
    expect(scrolls).toBe(true);
  });
});

/** A flag on a line its commit left alone. */
describe("An unchanged line's diff", () => {
  const page = given(() => open('still'));

  /** An agent may flag such a line, as with a guess that was there before. It still needs its surroundings (#1446). */
  test('Shows the flagged line with the lines round it', async () => {
    await expect.poll(() => numbers(page())).toEqual(range(47, 53));
    await cardOf(page()).locator('tr.flagged').getByText('line 50').waitFor();
  });
});

/** A flag on a pull request, unfolded but not yet opened to its full diff. */
describe("A pull request flag's evidence", () => {
  const page = given(() => open('whole'));

  /** Until Kevin asks, nothing: no line is flagged, so there is nothing to start from (#1927). */
  test('Shows no file until the full diff is asked for, and folds away again', async () => {
    const card = cardOf(page());
    await card.getByText('Show the full diff').waitFor();
    expect(await files(page())).toEqual([]);
    await card.getByText('Show the full diff').click();
    await expect.poll(() => files(page())).toContain('src/big.ts');
    await card.getByText('Show only the flagged lines').click();
    await expect.poll(() => files(page())).toEqual([]);
  });
});

/** A flag on a pull request, opened to its full diff. */
describe("A pull request flag's diff", () => {
  const page = given(() => openFull('whole'));

  /** The flag names one commit, but the pull request is what it is about: src/other.ts came in a later commit (#1504). */
  test('Is everything its pull request merged, not only the flagged commit', async () => {
    await expect
      .poll(() => files(page()))
      .toEqual(['docs/notes.md', 'src/big.ts', 'src/other.ts']);
    expect(
      await cardOf(page()).getByText('No merge commit found').count(),
    ).toBe(0);
  });

  /** Between two changed parts sits one row, with a button for each side of the gap (#1927). */
  test('One row stands for the lines left out between two changes', async () => {
    const rows = await diffOf(page(), 'src/big.ts')
      .locator('tr.expand')
      .evaluateAll(all =>
        all.map(each =>
          [...each.querySelectorAll('button')].map(button =>
            button.getAttribute('aria-label'),
          ),
        ),
      );
    expect(rows).toEqual([
      ['show lines above'],
      ['show lines below', 'show lines above'],
      ['show lines below'],
    ]);
  });

  /** Once he has read all that lies between two changes, a gap with nothing in it would only be in the way (#1446). */
  test('Two changes meet once the lines between them are shown', async () => {
    const between = diffOf(page(), 'src/big.ts')
      .locator('tr.expand')
      .filter({ has: page().getByLabel('show lines above') })
      .getByLabel('show lines below');
    await expect
      .poll(() => numbers(page()))
      .toEqual([...range(2, 8), ...range(27, 34)]);
    await between.click();
    await expect
      .poll(() => numbers(page()))
      .toEqual([...range(2, 18), ...range(27, 34)]);
    await between.click();
    await expect.poll(() => numbers(page())).toEqual(range(2, 34));
    expect(
      await diffOf(page(), 'src/big.ts').locator('tr.expand').count(),
    ).toBe(2);
  });

  /** Files fold one by one, and stay folded when the card is drawn again (#1933). */
  test('Each file folds, and stays folded when another part of the diff changes', async () => {
    const notes = diffOf(page(), 'docs/notes.md');
    const code = diffOf(page(), 'src/big.ts');
    const isOpen = (each: typeof notes) =>
      each.evaluate(details => (details as HTMLDetailsElement).open);
    expect([await isOpen(notes), await isOpen(code)]).toEqual([true, true]);
    await code.locator('summary code').click();
    await notes.getByRole('button', { name: 'Diff' }).click();
    await notes.getByRole('button', { name: 'Rendered' }).waitFor();
    expect([await isOpen(notes), await isOpen(code)]).toEqual([true, false]);
  });

  /** Files such as other flags and workflows are rarely what a flag is about (#1932, #2586). */
  test('Files on dot paths show only once their box is ticked', async () => {
    await expect.poll(() => files(page())).not.toEqual([]);
    expect(await files(page())).not.toContain('.github/ci.yml');
    await cardOf(page())
      .getByLabel('show dot paths, such as .tf/ and .github/')
      .check();
    await expect.poll(() => files(page())).toContain('.github/ci.yml');
  });

  /** Kevin reads a document as a document, and its changed lines when he wants them (#1928). */
  test('A markdown file is drawn as a document, with its lines one button away', async () => {
    const notes = diffOf(page(), 'docs/notes.md');
    await notes.getByRole('heading', { name: 'Notes' }).waitFor();
    await notes.getByRole('button', { name: 'Diff' }).click();
    await notes.getByText('Read **these**.').waitFor();
    await notes.getByRole('button', { name: 'Rendered' }).click();
    await notes.getByRole('heading', { name: 'Notes' }).waitFor();
  });
});

/** A flag whose pull request landed on a train with others. */
describe("A train rider's diff", () => {
  const page = given(() => openFull('rider'));

  /** A train lands several pull requests in one merge. Its flags once named the train and showed every rider's files (#2585). */
  test('Names its own pull request, and shows only its own files', async () => {
    await cardOf(page())
      .locator('header')
      .getByRole('link', { name: '#81 Rides a train' })
      .waitFor();
    await expect.poll(() => files(page())).toEqual(['src/rider-81.ts']);
  });
});

/** A flag on a commit no pull request merged. */
describe("A lone commit's diff", () => {
  const page = given(() => openFull('alone'));

  /** It still has a diff, and the card says it is only that (#1504). */
  test('Shows its own commit, and says no merge was found', async () => {
    await cardOf(page()).getByText('No merge commit found').waitFor();
    await expect.poll(() => files(page())).toEqual(['src/alone.ts']);
  });
});
