import { beforeAll } from 'vitest';
import { openPage, ready } from './browser.ts';
import { seedStore } from './store.ts';
import { feeder, startTrain, trainRun, trainStore } from './train.ts';
import { pushTrain, trainCheckout } from './train-git.ts';
import { serveWebPane } from './web-pane.ts';
import { whenDone } from './when-done.ts';
import { until } from './until.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// Train #40 is testing `rider`, so the pull requests in `waiting` wait for the next one.
export const oneTesting = (
  checkout: Checkout,
  rider: number,
  waiting: number[],
  others: ReturnType<typeof feeder>[] = [],
) => {
  const { cwd, heads, main, repo } = checkout;
  const sha = pushTrain(cwd, main, new Map([[rider, heads.get(rider) ?? '']]));
  return {
    ...trainStore(checkout, [
      ...[rider, ...waiting].map(number => feeder(checkout, number)),
      ...others,
      { number: 40, head: 'train', sha },
    ]),
    'runs/900.json': trainRun(repo, 900, 'train', sha, {
      status: 'in_progress',
      conclusion: null,
      pullRequests: [40],
    }),
  };
};

// The review site's trains tab, open beside tf's loop once `drawn` is on it. `pulls` have commits on origin, and
// `files` is the store as the sync leaves it.
const opened = async (
  repo: string,
  pulls: number[],
  files: (checkout: Checkout) => Record<string, unknown>,
  drawn: string,
  options: Parameters<typeof trainCheckout>[2] = {},
) => {
  const checkout = await trainCheckout(repo, pulls, options);
  const { cwd } = checkout;
  const {
    env,
    github,
    stop: stopLoop,
  } = await startTrain(checkout, files(checkout));
  const { url, stop } = await serveWebPane({ cwd, env });
  whenDone(stop);
  await until(
    async () =>
      (await fetch(new URL('api/system', url)).catch(() => undefined))?.ok ===
      true,
    20_000,
  );
  const { page } = await openPage(new URL('/trains/', url).href);
  await ready(page, page.locator(drawn));
  return {
    checkout,
    env,
    github,
    stopLoop,
    page,
    url,
    // Changes the store, as the sync does while the tab is open.
    seed: (changed: Record<string, unknown>) => seedStore(cwd, changed),
  };
};

// One tab for every test in the file or describe that calls it.
export const trainsTab = (...args: Parameters<typeof opened>) => {
  let tab: Awaited<ReturnType<typeof opened>> | undefined;
  beforeAll(async () => {
    tab = await opened(...args);
  }, 60_000);
  return () => {
    if (!tab) {
      throw new Error('the trains tab is not open');
    }
    return tab;
  };
};
