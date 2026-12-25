// Reads the motion the trains tab plays: a change's moves last about a second, so these note where each starts and ends.
import type { Page } from 'playwright-core';
import { moving } from './browser.ts';
import { feeder, trainRun, trainStore } from './train.ts';
import { pushTrain } from './train-git.ts';
import { trainsTab } from './trains-tab.ts';
import { timeLeft } from './until.ts';

export const RUNNING = { status: 'in_progress', conclusion: null };

interface Move {
  pull: string | undefined;
  train: boolean;
  from: DOMRect;
  to: DOMRect;
  cut: boolean;
}

interface Recorder {
  moves: Move[];
  settle: () => void;
}

// Notes, from now on, each circle and train that starts to move: where it is drawn at the start and at the end. The page
// draws the next change once these moves end, so `settle` ends them at once; waiting circles go on drifting.
export const record = async (page: Page) => {
  await moving(page);
  await page.evaluate(() => {
    const moves: { cut: boolean }[] = [];
    const settle = () => {
      for (const motion of document.getAnimations()) {
        if (!(motion instanceof CSSAnimation)) {
          motion.finish();
        }
      }
    };
    Object.assign(globalThis, { moves, settle });
    const seen = new Set<Animation>();
    const note = (element: HTMLElement) => {
      const [motion] = element
        .getAnimations()
        .filter(each => !(each instanceof CSSAnimation || seen.has(each)));
      if (!motion) {
        return;
      }
      seen.add(motion);
      const at = (time: number) => {
        motion.currentTime = time;
        return element.getBoundingClientRect().toJSON();
      };
      const to = at(Number(motion.effect?.getComputedTiming().endTime) - 1);
      const move = {
        pull: element.dataset.pull,
        train: element.matches('section'),
        from: at(0),
        to,
        cut: false,
      };
      moves.push(move);
      new MutationObserver(() => {
        move.cut ||= !element.isConnected && motion.playState !== 'finished';
      }).observe(document, { childList: true, subtree: true });
    };
    new MutationObserver(() => {
      for (const element of document.querySelectorAll<HTMLElement>(
        '.board > .flight, .trains section.lane',
      )) {
        note(element);
      }
    }).observe(document.querySelector('.board') ?? document, {
      childList: true,
      subtree: true,
    });
  });
};

// The recorded move of pull request `pull`, its circle's or its train's, once it has started.
export const moveOf = async (page: Page, pull: number, train: boolean) => {
  const found = await page.waitForFunction(
    ([number, isTrain]) => {
      const { moves, settle } = globalThis as unknown as Recorder;
      settle();
      return moves.find(move => move.pull === number && move.train === isTrain);
    },
    [String(pull), train] as const,
    { timeout: timeLeft() },
  );
  return (await found.jsonValue()) as Move;
};

// Every recorded move of pull request `pull`'s circle, in order.
export const movesOf = (page: Page, pull: number) =>
  page.evaluate(
    number =>
      (globalThis as unknown as Recorder).moves.filter(
        move => move.pull === number && !move.train,
      ),
    String(pull),
  );

// Ends each move until the board shows `selector` with `text` in it.
export const settledOn = (page: Page, selector: string, text = '') =>
  page.waitForFunction(
    ([wanted, words]) => {
      (globalThis as unknown as Recorder).settle();
      return (
        !document.querySelector('.flight') &&
        document.querySelector(wanted)?.textContent?.includes(words)
      );
    },
    [selector, text] as const,
    { timeout: timeLeft() },
  );

// Where pull request `pull`'s last move took its circle, and where the circle `selector` finds sits. Read together, so no
// redraw falls between the two.
export const seatOf = async (page: Page, pull: number, selector: string) => {
  const found = await page.waitForFunction(
    ([number, wanted]) => {
      const { moves, settle } = globalThis as unknown as Recorder;
      settle();
      const seat = document.querySelector(wanted)?.getBoundingClientRect();
      const last = moves.findLast(move => move.pull === number && !move.train);
      return (
        !document.querySelector('.flight') &&
        seat &&
        last && { last: last.to, seat: seat.toJSON() as DOMRect }
      );
    },
    [String(pull), selector] as const,
    { timeout: timeLeft() },
  );
  return (await found.jsonValue()) as { last: DOMRect; seat: DOMRect };
};

export const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox({ timeout: timeLeft() });
  if (!box) {
    throw new Error(`${selector} is not drawn`);
  }
  return box;
};

// Train #40 tests #11 while #12 and #13 wait.
export const trainOfOne = () =>
  trainsTab(
    'acme/widgets',
    [11, 12, 13],
    checkout => {
      const { cwd, heads, main } = checkout;
      const sha = pushTrain(cwd, main, new Map([[11, heads.get(11) ?? '']]));
      return {
        ...trainStore(checkout, [
          ...[11, 12, 13].map(number => feeder(checkout, number)),
          { number: 40, head: 'train', sha },
        ]),
        'runs/900.json': trainRun('acme/widgets', 900, 'train', sha, RUNNING),
      };
    },
    'section.apart li.cell[data-pull="13"]',
  );
