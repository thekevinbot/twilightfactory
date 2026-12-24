import { chromium, type Page } from 'playwright-core';
import { whenDone } from './when-done.ts';

// One Chromium per worker, launched at import: a cold launch alone can outlast the 1s hook cap. Playwright kills it when
// the worker exits. It finds this machine at tf.test, a name that isn't localhost, as Kevin opens the site from another
// machine.
export const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP tf.test 127.0.0.1'],
});

// A page in a context of its own, closed when the test or its file ends, with the errors its scripts threw. `before`
// sets the page up before it loads anything. It asks for no motion, as a train that slides for a second can't be
// clicked meanwhile; a spec about motion calls `moving`.
export const openPage = async (
  url: string,
  before?: (page: Page) => Promise<unknown>,
) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  whenDone(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await before?.(page);
  await page.goto(url);
  return { page, errors };
};

export const moving = (page: Page) =>
  page.emulateMedia({ reducedMotion: 'no-preference' });
