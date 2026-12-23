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
import { beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { browser } from '../../../utils/browser.ts';
import { until } from '../../../utils/delivery.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { seedStore } from '../../../utils/store.ts';
import { feeder, trainRun, trainStore } from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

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
// site up. The site starts first when `siteFirst`, else beside the loop.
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
  const stop = async () => {
    site.stop();
    running.stop();
    await github.stop();
  };
  return { checkout, store, github, url: site.url, stop };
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
  onTestFinished(() => page.close());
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

const trainTwo = (checkout: Checkout) =>
  [12, 13, 14].map(number =>
    contains(
      checkout.origin,
      checkout.heads.get(number) ?? '',
      'refs/heads/train-2',
    ),
  );

// Each test's world boots in a hook of its own: three loops and sites booting in one hook took over its 1000 ms on
// Actions.
const booted = (pulls: number[], siteFirst = false) => {
  let world: Awaited<ReturnType<typeof waiting>> | undefined;
  beforeAll(async () => {
    world = await waiting(pulls, siteFirst);
    return () => world?.stop();
  });
  return () => {
    if (!world) {
      throw new Error('no world');
    }
    return world;
  };
};

/** Kevin, #2732: "We need a manual way to launch a new train." */
describe('Start a train now, with a train in flight and two pull requests waiting under 30 minutes', () => {
  const first = booted([]);

  /** tf would wait before starting another. The button starts it at once, as `train-2` on main, holding #13 and #14 and not #12. */
  test('starts a second train holding both', async () => {
    const { checkout, github, url } = first();
    const opened = openedBy(github);
    const { button } = await trainsTab(url);
    expect(await opened()).toEqual([]);
    await button.click();
    await expect
      .poll(opened, { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
    expect(trainTwo(checkout)).toEqual([false, true, true]);
  });

  const siteFirst = booted([], true);

  /**
   * The review server can start before tf's loop answers, as on a fresh boot or a loop restart. The address it prints
   * must still let the page write: one printed without the loop's key left every write a 403, and the button did
   * nothing (#3147, #3104, #3110).
   */
  test('starts it from a review server started before the loop', async () => {
    const { github, url } = siteFirst();
    const { button } = await trainsTab(url);
    await button.click();
    await expect
      .poll(openedBy(github), { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
  });

  const redrawn = booted([15]);

  /**
   * A click is a press and a release. The tab redraws whenever what it shows changes, here because #15 opened, and a
   * redraw that replaced the button between the two lost the click: no train started (#3017, #3104).
   */
  test('starts it when the tab redraws between press and release', async () => {
    const { checkout, store, github, url } = redrawn();
    const { page, button } = await trainsTab(url);
    await button.hover();
    await page.mouse.down();
    await seedStore(checkout.cwd, store([feeder(checkout, 15, 'CONFLICTING')]));
    await page
      .locator('section.apart li.cell[data-pull="15"]')
      .waitFor({ timeout: WAIT_MS });
    await page.mouse.up();
    await expect
      .poll(openedBy(github), { timeout: WAIT_MS, interval: 10 })
      .toEqual([['train-2', 'Train 2']]);
  });
});
