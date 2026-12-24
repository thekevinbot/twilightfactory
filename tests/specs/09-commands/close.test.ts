/**
 * `tf close <issue>` closes an issue as not planned, with the open pull request on its branch (#1624). The loop does it,
 * and finds that pull request in the sync's copy of GitHub, as only the one sync reads GitHub (#3273, #1474).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { openPull } from '../../utils/train.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

const close = (...numbers: string[]) => {
  const { cwd, env } = tf();
  return promisify(execFile)('tf', ['close', ...numbers], {
    cwd,
    env: { ...process.env, ...env },
  });
};

// The paths of what was closed, in order.
const closed = async () =>
  (await tf().github.writes())
    .filter(write => write.startsWith('PATCH '))
    .map(write => write.slice(write.indexOf(`/repos/${repo}/`)));

/** Issue #91, whose agent opened pull request #92 from `issue-91`. */
describe('tf close', () => {
  /** Nobody names #92, and GitHub's own list holds none, so tf must find it in the copy. It closes before the issue (#1057). */
  test("closes the open pull request on the issue's branch, then the issue, and reads nothing from GitHub", async () => {
    const { sha, seed, github } = tf();
    await seed({
      'pull-requests/92.json': openPull(repo, 92, 'issue-91', sha, {
        state: 'closed',
      }),
      'pull-requests/93.json': openPull(repo, 93, 'issue-91', sha),
    });
    await close('91');
    expect(await closed()).toEqual([
      `/repos/${repo}/pulls/93`,
      `/repos/${repo}/issues/91`,
    ]);
    expect(
      (await github.requests()).filter(({ method }) => method === 'GET'),
    ).toEqual([]);
  });

  /** A failure there leaves the issue open, so Kevin can close it again (#1057, #1544). */
  test('leaves the issue open and says so when its pull request fails to close', async () => {
    const { sha, seed, github } = tf();
    await github.refuseClose(93);
    await seed({
      'pull-requests/93.json': openPull(repo, 93, 'issue-91', sha),
    });
    await expect(close('91')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(
        /^tf: couldn't close #91: .*No closing today/,
      ),
    });
    expect(await closed()).toEqual([`/repos/${repo}/pulls/93`]);
  });
});
