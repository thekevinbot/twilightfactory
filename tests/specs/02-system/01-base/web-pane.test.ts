/** The web pane on the base state's idle repository: it shows main passing, and tf writes nothing. */
import { beforeAll, expect, test } from 'vitest';
import { openPage, ready } from '../../../utils/browser.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { serveWebPane } from '../../../utils/web-pane.ts';

let github: Awaited<ReturnType<typeof idleGitHub>>;
let opened: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  const repo = 'acme/widgets';
  const { cwd, sha } = await checkout(repo);
  github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
  });
  const loop = await runLoop(cwd, github.env);
  const site = await serveWebPane({ cwd, env: loop.env });
  opened = await openPage(site.url);
  await ready(opened.page, opened.page.getByText('🟢', { exact: true }));
  return async () => {
    site.stop();
    loop.stop();
    await github.stop();
  };
}, 60_000);

/** The review site asks tf's loop for its state and draws main's passing run, read from the sync's store (#3396). */
test('The web pane shows main passing on an idle repository, and tf writes nothing to GitHub', async () => {
  const { page, errors } = opened;
  expect(await page.title()).toBe('tf review');
  expect(await page.getByText('🟢', { exact: true }).isVisible()).toBe(true);
  expect(errors).toEqual([]);
  expect(await github.unanswered()).toEqual([]);
  expect(await github.writes()).toEqual([]);
});
