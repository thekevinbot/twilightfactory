/**
 * `tf status` reads the sync's copy of GitHub, like every other read in tf: nothing but the one sync reads GitHub
 * (#3273, #1474). Here GitHub answers every list empty, so a status that read GitHub itself would list nothing.
 */
import { onTestFinished, expect, test } from 'vitest';
import { idleGitHub } from '../../utils/github.ts';
import { runLoop, tfStatus } from '../../utils/loop.ts';
import { checkout } from '../../utils/repo.ts';
import { mainRun, seedStore } from '../../utils/store.ts';
import { openPull } from '../../utils/train.ts';

const repo = 'acme/widgets';

/** Issue #91, pull request #12 and run 7 on main, only in the copy, show in `tf status`. */
test('tf status lists the open issues, recent pull requests and runs on main from the copy of GitHub', async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/7.json': mainRun(7, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Widget',
      body: '',
      state: 'open',
      labels: ['bug'],
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
    // Merged, so the loop has no work for it: an open one slowed the spec files after this one by a third.
    'pull-requests/12.json': openPull(repo, 12, 'issue-12', sha, {
      state: 'merged',
    }),
  });
  const loop = await runLoop(cwd, github.env);
  onTestFinished(async () => {
    loop.stop();
    await github.stop();
  });
  const lines = (await tfStatus(cwd, loop.env)).split('\n');
  expect(lines).toEqual(
    expect.arrayContaining([
      `  #91 "Widget" [bug] https://github.com/${repo}/issues/91`,
      `  #12 merged "Pull request 12" by thekevinbot from issue-12 https://github.com/${repo}/pull/12`,
      expect.stringMatching(
        new RegExp(
          `^  .* completed success ${sha.slice(0, 7)} .*/actions/runs/7$`,
        ),
      ),
    ]),
  );
});
