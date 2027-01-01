/**
 * `tf close <issue>` closes an issue as not planned, with the open pull request on its branch (#1624). The loop does it,
 * and finds that pull request in the sync's copy of GitHub, as only the one sync reads GitHub (#3273, #1474).
 */
import { describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { given } from '../../utils/given.ts';
import { openPull } from '../../utils/train.ts';
import { until } from '../../utils/until.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

const close = (number: string) => runTf(tf().cwd, tf().env, 'close', number);

// The paths of what was closed, in order.
const closed = async () =>
  (await tf().github.writes())
    .filter(write => write.startsWith('PATCH '))
    .map(write => write.slice(write.indexOf(`/repos/${repo}/`)));

/** Issue #91, whose agent opened pull request #92 from `issue-91`. */
describe('tf close', () => {
  /** The sync has read GitHub: #93 is open on the issue's branch, and #92 was closed before it. */
  describe('With the pull request in the copy', () => {
    given(async () => {
      const { sha, seed } = tf();
      await seed({
        'pull-requests/92.json': openPull(repo, 92, 'issue-91', sha, {
          state: 'closed',
        }),
        'pull-requests/93.json': openPull(repo, 93, 'issue-91', sha),
      });
    });

    /** Nobody names #93, and GitHub's own list holds none, so tf must find it in the copy. It closes before the issue (#1057). */
    test("closes the open pull request on the issue's branch, then the issue, and reads nothing from GitHub", async () => {
      expect(await close('91')).toEqual({ code: 0, stdout: '', stderr: '' });
      expect(await closed()).toEqual([
        `/repos/${repo}/pulls/93`,
        `/repos/${repo}/issues/91`,
      ]);
      expect(
        (await tf().github.requests()).filter(({ method }) => method === 'GET'),
      ).toEqual([]);
    });

    /** A failure there leaves the issue open, so Kevin can close it again (#1057, #1544). */
    test('leaves the issue open and says so when its pull request fails to close', async () => {
      await tf().github.refuseClose(93);
      const { code, stderr } = await close('91');
      expect(code).toBe(1);
      expect(stderr).toMatch(/^tf: couldn't close #91: .*No closing today/);
      expect(await closed()).toEqual([`/repos/${repo}/pulls/93`]);
    });
  });

  /**
   * In a new checkout tf may not have read #93 yet. Closing #91 alone would leave #93 open with nothing to close it, so
   * tf waits until it has read all of GitHub once (#3396).
   */
  test('waits for the first read of GitHub, so no pull request stays open', async () => {
    const { sha, seed } = tf();
    const closing = close('91');
    await until(async () => (await closed()).length > 0, 200);
    await seed({
      'pull-requests/93.json': openPull(repo, 93, 'issue-91', sha),
    });
    expect(await closing).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(await closed()).toEqual([
      `/repos/${repo}/pulls/93`,
      `/repos/${repo}/issues/91`,
    ]);
  });
});
