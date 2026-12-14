import { chromium } from 'playwright-core';
import { onTestFinished } from 'vitest';

// A page in a fresh Chromium, closed when the test ends, with the errors its scripts threw.
export const openPage = async (url: string) => {
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => {
    errors.push(error.message);
  });
  await page.goto(url);
  return { page, errors };
};
