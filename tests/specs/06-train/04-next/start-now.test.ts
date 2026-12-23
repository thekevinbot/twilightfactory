/**
 * The review site's "Start a train now" button starts a train at once for the pull requests waiting behind one in
 * flight, without the 30 minutes tf waits on its own (#2732, #2217, #2618). The click only asks tf's loop through the
 * review site's /api; the train is built the way tf builds any other. Read from the sync's copy of GitHub (#3396),
 * against a bare origin on disk.
 */
import { appendFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { browser } from '../../../utils/browser.ts';
import { until } from '../../../utils/delivery.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { seedStore } from '../../../utils/store.ts';
import { feeder, trainRun, trainStore } from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';
import { whenDone } from '../../../utils/when-done.ts';

const repo = 'acme/widgets';
const WAIT_MS = 1000;

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

const contains = (origin: string, sha: string, ref: string) => {
  try {
    git(origin, 'merge-base', '--is-ancestor', sha, ref);
    return true;
  } catch {
    return false;
  }
};

// #12 on `train`, its run in progress, and #13 and #14 opened minutes ago behind it, with tf's loop and the review
// site up and its trains tab open. The site starts first when `siteFirst`, else beside the loop.
const waiting = async (pulls: number[], siteFirst = false) => {
  const checkout = await trainCheckout(repo, [12, 13, 14, ...pulls]);
  await appendFile(
    path.join(checkout.cwd, '.twilightfactory.toml'),
    '\n[review.server]\nport = 0\n',
  );
  const train = pushTrain(
    checkout.cwd,
    checkout.main,
    new Map([[12, checkout.heads.get(12) ?? '']]),
  );
  const store = (extra: ReturnType<typeof feeder>[] = []) => ({
    ...trainStore(checkout, [
      ...[12, 13, 14].map(number => feeder(checkout, number)),
      ...extra,
      { number: 40, head: 'train', sha: train },
    ]),
    'runs/9.json': trainRun(repo, 9, 'train', train, {
      status: 'in_progress',
      conclusion: null,
    }),
  });
  const [runtime, github] = await Promise.all([
    mkdtemp(path.join(tmpdir(), 'tf-runtime-')),
    idleGitHub(repo, checkout.main),
    seedStore(checkout.cwd, store()),
  ]);
  const env = { XDG_RUNTIME_DIR: runtime };
  const serve = () => serveWebPane({ cwd: checkout.cwd, env });
  const loop = () => runLoop(checkout.cwd, { ...github.env, ...env });
  const [site, running] = siteFirst
    ? [await serve(), await loop()]
    : await Promise.all([serve(), loop()]);
  // A page opened before the loop answers waits out the page's retry, so it opens once the site reaches the loop.
  await until(
    async () =>
      (await fetch(new URL('api/system', site.url)).catch(() => undefined))
        ?.ok === true,
    WAIT_MS,
  );
  const { page, button } = await trainsTab(site.url);
  const stop = async () => {
    await page.close();
    site.stop();
    running.stop();
    await github.stop();
  };
  return { checkout, store, github, page, button, stop };
};

// The heads and titles of the pull requests tf opened.
const openedBy = (github: Awaited<ReturnType<typeof idleGitHub>>) => async () =>
  (await github.requests())
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}/pulls`),
    )
    .map(({ body }) => {
      const { head, title } = JSON.parse(body);
      return [head, title];
    });

// The site's trains tab, with its start button once the loop lets it be pressed.
const trainsTab = async (url: string) => {
  const page: Page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
  });
  await page.goto(url);
  await page
    .locator('nav.pages')
    .getByRole('link', { name: 'trains', exact: true })
    .click({ timeout: WAIT_MS });
  const button = page.getByRole('button', { name: 'Start a train now' });
  await page
    .locator('button.start-train:enabled')
    .waitFor({ timeout: WAIT_MS });
  return { page, button };
};

// The mouse goes down on the button and stays down while #15 opens and the tab redraws.
const pressedThroughRedraw = async (
  opened: Awaited<ReturnType<typeof waiting>>,
) => {
  const { checkout, store, page, button } = opened;
  await button.hover();
  await page.mouse.down();
  await seedStore(checkout.cwd, store([feeder(checkout, 15, 'CONFLICTING')]));
  await page
    .locator('section.apart li.cell[data-pull="15"]')
    .waitFor({ timeout: 10_000 });
  return opened;
};

const trainTwo = (checkout: Checkout) =>
  [12, 13, 14].map(number =>
    contains(
      checkout.origin,
      checkout.heads.get(number) ?? '',
      'refs/heads/train-2',
    ),
  );

// Opens a world before each test and closes it after, so one is open at a time: three at once made a press take six
// times as long on one CPU.
const opening = (open: () => ReturnType<typeof waiting>) => {
  let world: Awaited<ReturnType<typeof waiting>> | undefined;
  beforeEach(async () => {
    world = await open();
    whenDone(world.stop);
  }, 60_000);
  return () => {
    if (!world) {
      throw new Error('no world open');
    }
    return world;
  };
};

/** Kevin, #2732: "We need a manual way to launch a new train." */
describe('Start a train now, with a train in flight and two pull requests waiting under 30 minutes', () => {
  const world = opening(() => waiting([]));

  /** tf would wait before starting another. The button starts it at once, as `train-2` on main, holding #13 and #14 and not #12. */
  test('starts a second train holding both', async () => {
    const { checkout, github, button } = world();
    const opened = openedBy(github);
    expect(await opened()).toEqual([]);
    await button.click();
    await expect
      .poll(opened, { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
    expect(trainTwo(checkout)).toEqual([false, true, true]);
  });
});

/**
 * The review server can start before tf's loop answers, as on a fresh boot or a loop restart. The address it prints
 * must still let the page write: one printed without the loop's key left every write a 403, and the button did
 * nothing (#3147, #3104, #3110).
 */
describe("Start a train now, from a review server started before tf's loop", () => {
  const world = opening(() => waiting([], true));

  /** The press reaches the loop that came up after the server, and the train starts. */
  test('starts a second train', async () => {
    const { github, button } = world();
    await button.click();
    await expect
      .poll(openedBy(github), { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
  });
});

/**
 * A click is a press and a release. The tab redraws whenever what it shows changes, here because #15 opened, and a
 * redraw that replaced the button between the two lost the click: no train started (#3017, #3104).
 */
describe('Start a train now, when the tab redraws between press and release', () => {
  const world = opening(() => waiting([15]).then(pressedThroughRedraw));

  /** The release still counts as a click on the button, and the train starts. */
  test('starts a second train', async () => {
    const { github, page } = world();
    expect(await openedBy(github)()).toEqual([]);
    await page.mouse.up();
    await expect
      .poll(openedBy(github), { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
  });
});
