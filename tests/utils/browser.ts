import { chromium, type Locator, type Page } from 'playwright-core';
import { SOON_MS } from './until.ts';
import { whenDone } from './when-done.ts';

// One Chromium per worker, launched at import: a cold launch alone can outlast the 1s hook cap. Playwright kills it when
// the worker exits. It finds this machine at tf.test, a name that isn't localhost, as Kevin opens the site from another
// machine.
export const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP tf.test 127.0.0.1'],
});

// As someone turning the wheel now and then. The site loads VS Code behind the open tab once nobody has touched the page
// for a second, and that holds the page's one thread for up to another on a slow machine (#3396).
const inUse = () => {
  setInterval(() => dispatchEvent(new Event('wheel')), 500);
};

// A page in a context of its own, closed when the test or its file ends, with the errors its scripts threw. `before`
// sets the page up before it loads anything. It asks for no motion, as a train that slides for a second can't be
// clicked meanwhile; a spec about motion calls `moving`. `untouched` is for a spec about what a page nobody uses does.
export const openPage = async (
  url: string,
  before?: (page: Page) => Promise<unknown>,
  { untouched = false } = {},
) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  whenDone(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  if (!untouched) {
    await page.addInitScript(inUse);
  }
  await before?.(page);
  await page.goto(url);
  return { page, errors };
};

// The address as the page has it. Playwright's own `page.url()` hears of a move within the page a moment after it.
export const addressOf = async (page: Page) =>
  new URL(await page.evaluate(() => location.href));

export const moving = (page: Page) =>
  page.emulateMedia({ reducedMotion: 'no-preference' });

// Resolves once the page's one thread has kept up for ten frames in a row. VS Code draws its tree well before it is done
// starting, and what a test does meanwhile waits for it.
export const calm = (page: Page) =>
  page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>();
    let last = performance.now();
    let onTime = 0;
    const frame = () => {
      const now = performance.now();
      onTime = now - last < 50 ? onTime + 1 : 0;
      last = now;
      if (onTime < 10) {
        requestAnimationFrame(frame);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(frame);
    return promise;
  });

// Ends a hook that opened a page: once `shown` is drawn and the page is idle, each step has only the test's second.
export const ready = async (page: Page, shown: Locator) => {
  await shown.waitFor({ timeout: 20_000 });
  await calm(page);
  page.setDefaultTimeout(SOON_MS);
};
