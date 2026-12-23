import { chromium } from 'playwright-core';
import { afterAll, onTestFinished } from 'vitest';

// One Chromium per spec file, launched at import: a cold launch alone can outlast the 1s hook cap. Vitest re-imports
// this per file in a reused worker, so each file closes its own, or they pile up.
export const browser = await chromium.launch();
afterAll(() => browser.close());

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
