/** The web pane on the base state's idle repository: it shows main passing, and tf writes nothing. */
import { beforeAll, expect, test } from 'vitest';
import { openPage } from '../../../utils/browser.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

let github: Awaited<ReturnType<typeof idleGitHub>>;
let site: Awaited<ReturnType<typeof serveWebPane>>;
beforeAll(async () => {
  const repo = 'acme/widgets';
  const { cwd, sha } = await checkout(repo);
  github = await idleGitHub(repo, sha);
  const loop = await runLoop(cwd, github.env);
  site = await serveWebPane({ cwd, env: loop.env });
  return async () => {
    site.stop();
    loop.stop();
    await github.stop();
  };
});

/** The review site asks tf's loop for its state and draws main's passing run. */
test('The web pane shows main passing on an idle repository, and tf writes nothing to GitHub', async () => {
  const { page, errors } = await openPage(site.url);
  expect(await page.title()).toBe('tf review');
  await page.getByText('🟢', { exact: true }).waitFor();
  expect(errors).toEqual([]);
  expect(await github.unanswered()).toEqual([]);
  expect(await github.writes()).toEqual([]);
});
