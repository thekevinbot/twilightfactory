import { chromium } from 'playwright-core';
import { afterAll } from 'vitest';
import { whenDone } from './when-done.ts';

// One Chromium per spec file, launched at import: a cold launch alone can outlast the 1s hook cap. Vitest re-imports
// this per file in a reused worker, so each file closes its own, or they pile up.
export const browser = await chromium.launch();
afterAll(() => browser.close());

// A page in a context of its own, closed when the test or its file ends, with the errors its scripts threw.
export const openPage = async (url: string) => {
  const context = await browser.newContext();
  whenDone(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await page.goto(url);
  return { page, errors };
};
