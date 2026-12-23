/** The docs site builds and its home page loads in a browser. If this fails, the published docs are broken. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { openPage } from '../../utils/browser.ts';
import { serveDocs } from '../../utils/docs.ts';

let docs: Awaited<ReturnType<typeof serveDocs>>;
beforeAll(async () => {
  docs = await serveDocs();
}, 60_000);
afterAll(() => docs?.stop());

/** Builds the site as CI would, serves the build, and opens its home page. */
test('It builds the docs and loads their home page', async () => {
  const { page, errors } = await openPage(docs.url);
  expect(await page.title()).toContain('Twilight Factory');
  await page
    .getByRole('heading', { level: 1, name: 'Twilight Factory' })
    .waitFor();
  expect(errors).toEqual([]);
});
