/**
 * Where everything stands on the trains tab: agents' issues, the pull requests waiting, the trains and main, left to
 * right (#1926, #2210, #2568). Kevin reads it at a glance, so each pull request is one circle in one place, and one no
 * train can take says why. All of it comes from the sync's copy of GitHub (#3390, #3396) and git.
 */
import { describe, expect, test } from 'vitest';
import { addressOf } from '../../../utils/browser.ts';
import { BUSY_PULLS, busyBoard } from '../../../utils/busy-board.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const github = `https://github.com/${repo}`;

/** One train testing, one split failed on a single pull request, six pull requests on no train and one agent at work. */
describe('The trains tab with something in every place', () => {
  const tab = trainsTab(
    repo,
    BUSY_PULLS,
    busyBoard,
    'section.apart li.cell[data-pull="14"] .countdown',
    { clash: [13, 19] },
  );
  const lane = (branch: string) =>
    tab().page.locator(`section.lane[data-branch="${branch}"]`);
  const circle = (pull: number) =>
    tab().page.locator(`li.cell[data-pull="${pull}"]`);
  const box = async (selector: string) => {
    const found = await tab()
      .page.locator(selector)
      .boundingBox({ timeout: timeLeft() });
    if (!found) {
      throw new Error(`${selector} is not drawn`);
    }
    return { ...found, right: found.x + found.width };
  };

  /** Kevin links to the tab by its address, so it has one of its own, and the bar says which tab he is on (#3225). */
  test('is the page at /trains/, marked in the bar', async () => {
    const { page } = tab();
    expect((await addressOf(page)).pathname).toBe('/trains/');
    expect(
      await page
        .locator('nav[aria-label="tabs"] a[aria-current="page"]')
        .getAttribute('data-tab', { timeout: timeLeft() }),
    ).toBe('trains');
  });

  /** The regular train comes first, then the splits, each with the pull requests it carries (#1926). */
  test('draws each train with its state and its pull requests', async () => {
    const drawn = await tab()
      .page.locator('section.lane')
      .evaluateAll(lanes =>
        lanes.map(each => [
          each.getAttribute('data-branch'),
          each.getAttribute('data-state'),
          Array.from(each.querySelectorAll('li.cell'), cell =>
            cell.getAttribute('data-pull'),
          ),
        ]),
      );
    expect(drawn).toEqual([
      ['train', 'testing', ['11', '12']],
      ['split-39-a', 'failed', ['13']],
    ]);
  });

  /** A click on a train's name opens its pull request, and one on its state opens its run (#2574). */
  test("links a train's name and state to GitHub", async () => {
    const link = (name: string) =>
      lane('train')
        .locator(`header a.${name}`)
        .getAttribute('href', { timeout: timeLeft() });
    expect([await link('branch'), await link('run')]).toEqual([
      `${github}/pull/40`,
      `${github}/actions/runs/900`,
    ]);
  });

  /** A failed split of one pull request has found what broke the train, so that one stands out (#1926). */
  test('marks the pull request that broke a train', async () => {
    expect(
      await tab()
        .page.locator('li.cell.culprit')
        .evaluateAll(cells => cells.map(cell => cell.dataset.pull)),
    ).toEqual(['13']);
  });

  /** Kevin couldn't tell why some circles can't be picked for a train, so each says so in a word, with the rest in its hover (#3226). */
  test.each([
    [15, 'conflicts', 'conflicts with main'],
    [16, 'draft', 'a draft'],
    [17, 'not main', 'into release'],
    [18, 'left out', 'left out of the last build'],
    [19, 'held', 'held off the train'],
  ])('says why #%i rides no train: %s', async (pull, word, reason) => {
    const waiting = tab().page.locator(
      `section.apart li.cell[data-pull="${pull}"]`,
    );
    expect(
      await waiting.locator('.why').textContent({ timeout: timeLeft() }),
    ).toBe(word);
    expect(await waiting.getAttribute('title')).toBe(
      `Pull request ${pull}: ${reason}`,
    );
  });

  /** One that will ride the next train needs no excuse. It has a clock until that train leaves, 30 minutes after it was opened (#2944). */
  test('counts down to the next train on the one waiting for it, and on no other', async () => {
    const clocks = tab().page.locator('li.cell .countdown');
    expect(
      await clocks.evaluateAll(all =>
        all.map(clock => [
          clock.closest('li')?.dataset.pull,
          clock.getAttribute('aria-label'),
        ]),
      ),
    ).toEqual([
      ['14', expect.stringMatching(/^the next train leaves in (?:19|20)m$/)],
    ]);
    expect(await circle(14).locator('.why').count()).toBe(0);
  });

  /** Kevin thinks in issues, so a circle shows its issue's number over a small PR link, and its own number only when it has none (#2213, #2571). */
  test("shows a pull request's issue, or its own number when it has none", async () => {
    const links = (pull: number) =>
      circle(pull)
        .locator(':scope > a')
        .evaluateAll(all =>
          all.map(link => [link.textContent, link.getAttribute('href')]),
        );
    expect(await links(18)).toEqual([
      ['#31', `${github}/issues/31`],
      ['PR', `${github}/pull/18`],
    ]);
    expect(await links(16)).toEqual([['#16', `${github}/pull/16`]]);
  });

  /** An issue an agent works on shows before it has a pull request, named in its hover (#2568). */
  test('shows the issue an agent works on', async () => {
    expect(
      await tab()
        .page.locator('section.working li.cell')
        .evaluateAll(cells =>
          cells.map(cell => [
            cell.dataset.issue,
            cell.getAttribute('title'),
            cell.querySelector('a')?.getAttribute('href'),
          ]),
        ),
    ).toEqual([['30', 'Draw the board', `${github}/issues/30`]]);
  });

  /** Main is the goal line at the right: a bare line as tall as the lanes, whose color and label say how main is (#2628, #3232). */
  test('draws main as a green line while it passes', async () => {
    const main = tab().page.locator('section.main');
    expect(
      await main.getAttribute('aria-label', { timeout: timeLeft() }),
    ).toMatch(/^main: /);
    expect(await main.getAttribute('data-tone')).toBe('green');
    expect(await main.textContent()).toBe('');
    expect((await box('section.main')).height).toBeCloseTo(
      (await box('.board > .trains')).height,
      0,
    );
  });

  /** Work moves left to right: an agent's issue, the queue, a train, main (#2210). Nothing passes the right edge (#2567). */
  test.each([1280, 1920])(
    'runs left to right across a %i pixel screen',
    async width => {
      const { page } = tab();
      await page.setViewportSize({ width, height: 720 });
      const board = await box('.board');
      const working = await box('section.working');
      const queue = await box('section.apart');
      const trains = await box('.board > .trains');
      const main = await box('section.main');
      expect(working.x - board.x).toBeLessThan(30);
      expect(working.right).toBeLessThanOrEqual(queue.x);
      expect(queue.right).toBeLessThanOrEqual(trains.x);
      expect(trains.right).toBeLessThanOrEqual(main.x);
      expect(main.right).toBeLessThanOrEqual(width);
      expect(main.right).toBeGreaterThan(width - 24);
    },
  );

  /** The queue is two circles wide, so a long one doesn't push the trains aside (#2882). */
  test('puts the queue two to a row', async () => {
    const lefts = await tab()
      .page.locator('section.apart li.cell')
      .evaluateAll(cells =>
        cells.map(cell => (cell instanceof HTMLElement ? cell.offsetLeft : -1)),
      );
    expect(lefts).toHaveLength(6);
    expect(new Set(lefts).size).toBe(2);
  });

  /** Pointing at a circle opens a card on its pull request, so Kevin needn't open GitHub to see what it touches (#3381). */
  test('opens a card on the pull request pointed at', async () => {
    const { page } = tab();
    await circle(18).hover({ timeout: timeLeft(), force: true });
    const card = page.locator('.pull-card:popover-open');
    await card.waitFor({ timeout: timeLeft() });
    expect(
      await card
        .locator('*:not(:has(*))')
        .evaluateAll(parts => parts.map(part => part.textContent)),
    ).toEqual([
      'Pull request 18',
      'left out',
      'branch-18 → main',
      '+1',
      '−0',
      '1 commit',
      'pr-18.txt',
      '+1',
      '−0',
      'View diff',
      'Open pull request',
    ]);
    expect(
      await card
        .getByRole('link')
        .evaluateAll(all => all.map(link => link.getAttribute('href'))),
    ).toEqual([`${github}/pull/18/files`, `${github}/pull/18`]);
    await page.mouse.move(0, 0);
    await card.waitFor({ state: 'hidden', timeout: timeLeft() });
  });

  /** A card with every file of a big pull request would cover the board, so it names six and counts the rest (#3381). */
  test('names six files on a card and counts the others', async () => {
    const { page } = tab();
    await circle(16).hover({ timeout: timeLeft(), force: true });
    const files = page.locator('.pull-card:popover-open .pull-card-files');
    await files.waitFor({ timeout: timeLeft() });
    expect(await files.locator('code').allTextContents()).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f'].map(name => `${name}.txt`),
    );
    expect(await files.locator('xpath=..').textContent()).toContain('2 more');
  });
});
