/**
 * `tf close <issue>` when GitHub takes the write and never answers (#836). The issue may be closed by then, so tf says it
 * failed rather than send the write twice.
 */
import { expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { admin } from '../../utils/github.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const ISSUE = `/repos/${repo}/issues/91`;
const tf = warmLoop(repo, { env: { TF_GITHUB_STALL_MS: '150' } });

/** A read would be asked once more; a write might already have landed, so tf sends it once and exits 1 (#836). */
test('tf close fails on a stalled write without sending it again', async () => {
  const { cwd, env, github, seed } = tf();
  const { token } = github;
  await admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 1,
      metadata: { token },
      request: {
        method: 'PATCH',
        urlPath: ISSUE,
        headers: { Authorization: { contains: token } },
      },
      response: { status: 200, jsonBody: {}, fixedDelayMilliseconds: 60_000 },
    }),
  });
  await seed();
  const { code, stderr } = await runTf(cwd, env, 'close', '91');
  expect(stderr).toMatch(/^tf: couldn't close #91: /);
  expect(code).toBe(1);
  expect(
    (await github.writes()).filter(write => write.endsWith(ISSUE)),
  ).toHaveLength(1);
});
