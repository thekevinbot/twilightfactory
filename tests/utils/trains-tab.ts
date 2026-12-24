import { beforeAll } from 'vitest';
import { openPage } from './browser.ts';
import { until } from './delivery.ts';
import { seedStore } from './store.ts';
import { startTrain } from './train.ts';
import { trainCheckout } from './train-git.ts';
import { serveWebPane } from './web-pane.ts';
import { whenDone } from './when-done.ts';

type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

// The review site's trains tab, open beside tf's loop once it has drawn `ready`. `pulls` have commits on origin, and
// `files` is the store as the sync leaves it.
const opened = async (
  repo: string,
  pulls: number[],
  files: (checkout: Checkout) => Record<string, unknown>,
  ready: string,
) => {
  const checkout = await trainCheckout(repo, pulls);
  const { cwd } = checkout;
  const { env, github } = await startTrain(checkout, files(checkout));
  const { url, stop } = await serveWebPane({ cwd, env });
  whenDone(stop);
  await until(
    async () =>
      (await fetch(new URL('api/system', url)).catch(() => undefined))?.ok ===
      true,
    20_000,
  );
  const { page } = await openPage(new URL('/trains/', url).href);
  await page.locator(ready).waitFor({ timeout: 20_000 });
  return {
    checkout,
    github,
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
