/**
 * A dispatch GitHub never answers. One once hung tf's look at main for hours, with every later look waiting behind it, so
 * each now has a time limit (#1575).
 */
import { expect, test } from 'vitest';
import { admin } from '../../../utils/github.ts';
import { given } from '../../../utils/given.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';
import { polled } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const DISPATCHES = `/repos/${repo}/actions/workflows/tests.yml/dispatches`;
const tf = warmLoop(repo, {
  env: {
    TF_MAIN_TICK_MS: '100',
    TF_GITHUB_STALL_MS: '150',
    TF_REFRESH_MS: '100',
  },
});

// GitHub takes each dispatch and stays silent.
const silent = given(async () => {
  const { github, sha, seed } = tf();
  const { token } = github;
  await admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 1,
      metadata: { token },
      request: {
        method: 'POST',
        urlPath: DISPATCHES,
        headers: { Authorization: { contains: token } },
      },
      response: { status: 204, fixedDelayMilliseconds: 60_000 },
    }),
  });
  const dispatches = async () =>
    (await github.writes()).filter(write => write.endsWith(DISPATCHES)).length;
  return { sha, seed, dispatches };
});

/** tf gives up on the first and sends it again, so main still gets its run (#1575). */
test('tf dispatches again when GitHub never answers its dispatch', async () => {
  const { sha, seed, dispatches } = silent();
  await seed({ [`statuses/${sha}.json`]: { sha, statuses: [] } });
  expect(await polled(dispatches, count => count >= 2)).toBeGreaterThanOrEqual(
    2,
  );
});
