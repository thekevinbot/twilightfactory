/** The web pane on the base state's idle repository: it shows main passing, and tf writes nothing. */
import { expect, test } from 'vitest';
import { openPage } from '../../utils/browser.ts';
import { idleGitHub } from '../../utils/github.ts';
import { runLoop } from '../../utils/loop.ts';
import { checkout } from '../../utils/repo.ts';
import { serveWebPane } from '../../utils/web-pane.ts';

/** The review site asks tf's loop for its state and draws main's passing run. */
test('The web pane shows main passing on an idle repository, and tf writes nothing to GitHub', { timeout: 1000 }, async () => {
  const repo = 'acme/widgets';
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const loop = await runLoop(cwd, github.env);
  const site = await serveWebPane({ cwd, env: loop.env });
  try {
    const { page, errors } = await openPage(site.url);
    await page.getByText('🟢', { exact: true }).waitFor({ timeout: 900 });
    expect(errors).toEqual([]);
  } finally {
    site.stop();
  }
  expect(await github.unanswered()).toEqual([]);
  expect(await github.writes()).toEqual([]);
});
