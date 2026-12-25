/**
 * The trains tab plays each change as motion, so a glance says what just happened (#2213): a pull request slides into
 * the train that takes it, a train that passed slides into main, and a failed one drops as its halves take its riders.
 * Each motion lasts about a second, so these specs read where it starts and ends rather than watch it.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import {
  boxOf,
  moveOf,
  movesOf,
  record,
  RUNNING,
  seatOf,
  settledOn,
  trainOfOne,
} from '../../../utils/board-motion.ts';
import {
  feeder,
  openPull,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { pushTrain } from '../../../utils/train-git.ts';
import { trainsTab } from '../../../utils/trains-tab.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';

/** Train #40 tests #11 while #12 and #13 wait. It takes #13 too, passes and lands, and #41 starts with #12. */
describe('A train that passes', () => {
  const tab = trainOfOne();
  let batch = '';
  beforeAll(() => record(tab().page));

  /** Waiting circles drift like bubbles, and ones on a train hold still, so the two read apart at a glance (#2213). */
  test('the waiting circles float and the riders hold still', async () => {
    const { page } = tab();
    const moved = await page.locator('li.cell').evaluateAll(cells => {
      const at = (time: number) => {
        for (const motion of document.getAnimations()) {
          motion.currentTime = time;
        }
        return cells.map(cell => cell.getBoundingClientRect().y);
      };
      const [before, after] = [at(0), at(1750)];
      return cells.map((cell, index) => [
        cell.dataset.pull,
        after[index] !== before[index],
      ]);
    });
    expect(moved.toSorted()).toEqual([
      ['11', false],
      ['12', true],
      ['13', true],
    ]);
  });

  /** The circle travels from the queue to its train, rather than vanishing from one and showing in the other (#2213). */
  test('a waiting circle slides into the train that takes it', async () => {
    const { checkout, page, seed } = tab();
    const { cwd, heads, main } = checkout;
    const queued = await boxOf(page, 'section.apart li.cell[data-pull="13"]');
    const riders = [11, 13].map(
      number => [number, heads.get(number) ?? ''] as const,
    );
    batch = pushTrain(cwd, main, new Map(riders));
    await seed({
      'pull-requests/40.json': openPull(repo, 40, 'train', batch),
      'runs/901.json': trainRun(repo, 901, 'train', batch, RUNNING),
    });
    const { from } = await moveOf(page, 13, false);
    expect(Math.abs(from.x - queued.x)).toBeLessThan(10);
    expect(Math.abs(from.y - queued.y)).toBeLessThan(10);
    const { last, seat } = await seatOf(
      page,
      13,
      'section.lane[data-pull="40"] li.cell[data-pull="13"]',
    );
    expect(last.x).toBeCloseTo(seat.x, 0);
    expect(last.y).toBeCloseTo(seat.y, 0);
  });

  /** A landed train goes where its changes went, into main, and the next one grows in its place (#2213). */
  test('it slides into main, and the next train grows', async () => {
    const { checkout, page, seed } = tab();
    const { cwd, heads, main } = checkout;
    await seed({ 'runs/901.json': trainRun(repo, 901, 'train', batch) });
    await settledOn(page, '.lane[data-state="passed"]');
    const next = pushTrain(cwd, main, new Map([[12, heads.get(12) ?? '']]));
    const landed = { state: 'merged' };
    await seed({
      'pull-requests/11.json': openPull(
        repo,
        11,
        'issue-11',
        heads.get(11) ?? '',
        landed,
      ),
      'pull-requests/13.json': openPull(
        repo,
        13,
        'issue-13',
        heads.get(13) ?? '',
        landed,
      ),
      'pull-requests/40.json': openPull(repo, 40, 'train', batch, landed),
      'pull-requests/41.json': openPull(repo, 41, 'train', next),
      'runs/902.json': trainRun(repo, 902, 'train', next, RUNNING),
    });
    const gone = await moveOf(page, 40, true);
    const goal = await boxOf(page, 'section.main');
    expect(gone.from.x).toBeLessThan(goal.x);
    expect(gone.to.x).toBeCloseTo(goal.x, 0);
    expect(gone.to.y).toBeCloseTo(goal.y, 0);
    const grown = await moveOf(page, 41, true);
    expect(grown.from.height).toBeLessThan(grown.to.height / 2);
  });
});

/** Train #40 takes #13, and #12 turns into a draft while #13 is still on its way. */
describe('Two changes in one second', () => {
  const tab = trainOfOne();
  beforeAll(() => record(tab().page));

  /** The second change used to wipe the circle in mid-flight, so it jumped to its place (#2213). */
  test('the second waits for the slide to end', async () => {
    const { checkout, page, seed } = tab();
    const { cwd, heads, main } = checkout;
    const pull = (number: number, fields = {}) =>
      openPull(
        repo,
        number,
        `issue-${number}`,
        heads.get(number) ?? '',
        fields,
      );
    const riders = [11, 13].map(
      number => [number, heads.get(number) ?? ''] as const,
    );
    const sha = pushTrain(cwd, main, new Map(riders));
    await seed({
      'pull-requests/40.json': openPull(repo, 40, 'train', sha),
      'runs/901.json': trainRun(repo, 901, 'train', sha, RUNNING),
    });
    await page.locator('.board > .flight[data-pull="13"]').evaluate(
      () => {
        for (const motion of document.getAnimations()) {
          motion.pause();
        }
      },
      undefined,
      { timeout: timeLeft() },
    );
    await seed({ 'pull-requests/12.json': pull(12, { draft: true }) });
    await page.waitForFunction(
      async () => {
        const answer = await fetch('/api/system');
        return (await answer.text()).includes('a draft');
      },
      undefined,
      { timeout: timeLeft() },
    );
    await settledOn(page, 'section.apart li.cell[data-pull="12"]', 'draft');
    const moves = await movesOf(page, 13);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.filter(({ cut }) => cut)).toEqual([]);
  });
});

/** Train #40 tests #11 and #12 and then fails. tf splits it, and its pull request closes. */
describe('A train that fails', () => {
  let sha = '';
  const tab = trainsTab(
    repo,
    [11, 12],
    checkout => {
      const { cwd, heads, main } = checkout;
      const riders = [11, 12].map(
        number => [number, heads.get(number) ?? ''] as const,
      );
      sha = pushTrain(cwd, main, new Map(riders));
      return {
        ...trainStore(checkout, [
          ...[11, 12].map(number => feeder(checkout, number)),
          { number: 40, head: 'train', sha },
        ]),
        'runs/900.json': trainRun(repo, 900, 'train', sha, {
          ...RUNNING,
          pullRequests: [40],
        }),
      };
    },
    'section.lane[data-branch="train"] li.cell[data-pull="12"]',
  );
  let rode: Awaited<ReturnType<typeof boxOf>>;
  beforeAll(async () => {
    const { page, seed } = tab();
    rode = await boxOf(page, 'li.cell[data-pull="12"]');
    await record(page);
    await seed({
      'runs/900.json': trainRun(repo, 900, 'train', sha, {
        conclusion: 'failure',
        pullRequests: [40],
      }),
    });
    await page
      .locator('section.lane[data-branch="split-40-b"] li.cell[data-pull="12"]')
      .waitFor({ state: 'attached', timeout: 20_000 });
  }, 60_000);

  /** Each half takes its own pull requests with it, so Kevin sees where they went (#2213, #2941). */
  test('its circles slide into its halves', async () => {
    const { page } = tab();
    const [first] = await movesOf(page, 12);
    expect(first?.from.y).toBeCloseTo(rode.y, 0);
    const { last, seat } = await seatOf(
      page,
      12,
      'section.lane[data-branch="split-40-b"] li.cell[data-pull="12"]',
    );
    expect(last.x).toBeCloseTo(seat.x, 0);
    expect(last.y).toBeCloseTo(seat.y, 0);
  });

  /** The failed train drops out of the way of its halves; it doesn't go to main, where nothing of it landed (#2213). */
  test('it drops away once its pull request closes', async () => {
    const { page, seed } = tab();
    await seed({
      'pull-requests/40.json': openPull(repo, 40, 'train', sha, {
        state: 'closed',
      }),
    });
    const { from, to } = await moveOf(page, 40, true);
    expect(to.x).toBeCloseTo(from.x, 0);
    expect(to.y).toBeGreaterThan(from.y + 30);
  });
});
