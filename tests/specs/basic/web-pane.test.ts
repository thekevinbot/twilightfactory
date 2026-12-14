/** tf's web pane starts and its page loads in a browser. If this fails, Kevin has no page to review merged work on. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openPage } from '../../utils/browser.ts';
import { serveWebPane } from '../../utils/web-pane.ts';

let site: Awaited<ReturnType<typeof serveWebPane>>;
beforeAll(async () => {
  site = await serveWebPane();
}, 1000);
afterAll(() => site?.stop());

/** Starts the site as tf does and opens its page. */
test('It serves the web pane and loads its page', async () => {
  const { page, errors } = await openPage(site.url);
  expect(await page.title()).toBe('tf review');
  // A fixed label of the pane, drawn once its script has run.
  await page.getByText('release', { exact: true }).waitFor();
  expect(errors).toEqual([]);
});
