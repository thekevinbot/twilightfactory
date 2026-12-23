import { chromium } from 'playwright-core';
import { onTestFinished } from 'vitest';

// One Chromium per worker, launched at import: a cold launch alone can outlast the 1s hook cap. Playwright kills it
// when the worker exits.
export const browser = await chromium.launch();

// A page in a context of its own, closed when the test ends, with the errors its scripts threw.
export const openPage = async (url: string) => {
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await page.goto(url);
  return { page, errors };
};
