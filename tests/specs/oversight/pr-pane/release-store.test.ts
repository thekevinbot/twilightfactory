/**
 * tf's release check reads the latest release from its local store, the copy of GitHub's releases its loop keeps under
 * `.twilightfactory/releases/`, never from a read of GitHub's latest release (#3397, #3273).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, startLoop, loopLog } from '../../../utils/tf.ts';

const state = async (cwd: string, env: NodeJS.ProcessEnv) => {
  const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
  return JSON.parse(stdout) as { release?: { due: boolean; since?: string } };
};

/**
 * GitHub's release list names v2026.11.01-aaaaaaa as the newest release. The loop copies the list, and the release it
 * offers counts its commits since that tag, without ever asking GitHub for its latest release.
 */
test("The release on offer counts from the store's newest release, with no read of GitHub's latest release", async () => {
  const cwd = await gitRepo();
  const { log } = await wiremockRequests();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('pr-pane/release-due', log, 'gho_release_store') });
  await expect
    .poll(async () => (await state(cwd, env)).release, { timeout: 20_000 })
    .toMatchObject({ due: true, since: '3 commits since v2026.11.01-aaaaaaa' });

  const sent = requestLog(loopLog(log)) as { method: string; url: string }[];
  expect(sent.filter(({ url }) => /\/releases\/latest(?:[/?]|$)/.test(url))).toEqual([]);
}, 40_000);
