/** Main's state comes from the sync's copy of GitHub in the checkout, never from tf's own reads of GitHub (#3396). */
import { setTimeout as sleep } from 'node:timers/promises';
import { beforeAll, expect, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';

const repo = 'acme/widgets';
let github: Awaited<ReturnType<typeof idleGitHub>>;
beforeAll(async () => {
  const { cwd, sha } = await checkout(repo);
  // GitHub says main passed; the store says it failed, so only a store read files a fixer.
  github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/7.json': mainRun(7, sha, { conclusion: 'failure' }),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
  });
  const loop = await runLoop(cwd, github.env);
  return async () => {
    loop.stop();
    await github.stop();
  };
}, 60_000);

const filed = async () =>
  (await github.writes()).filter(write =>
    write.endsWith(`/repos/${repo}/issues`),
  );

/** The store holds a failed run on main's head and no fixer, so tf files one on GitHub. */
test('tf files a fixer for a failed run on main that only the store holds', async () => {
  const deadline = Date.now() + 700;
  while ((await filed()).length === 0 && Date.now() < deadline) {
    await sleep(50);
  }
  expect(await filed()).toHaveLength(1);
});
