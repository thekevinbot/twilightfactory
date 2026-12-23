/**
 * No pull request waits on Kevin, so an open draft goes ready with auto-merge on, approved or not (#1233). Each spec runs
 * `tf run` on a fixture whose one open pull request, #41, is a draft with no review and no auto-merge, and reads what it
 * sent GitHub (#2370).
 */
import { expect, test, vi } from 'vitest';
import { wiremockEnv, wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { startLoop, loopLog } from '../../../utils/tf.ts';

interface Sent {
  method: string;
  url: string;
  body: string;
}

const isEnable = ({ url, body }: Sent) => url.endsWith('/graphql') && String(body).includes('enablePullRequestAutoMerge');

const loopRequests = async (token: string) => {
  const { log } = await wiremockRequests();
  startLoop(await gitRepo(), { ...process.env, ...wiremockEnv('pull-request-machine/draft', log, token) });
  await vi.waitFor(
    () => {
      if (!requestLog(loopLog(log)).some(isEnable)) {
        throw new Error('auto-merge not yet sent');
      }
    },
    { timeout: 20_000 },
  );
  return requestLog(loopLog(log)) as Sent[];
};

/** Reviews no longer decide anything, so tf spends no request on them. */
test('A draft is never read for reviews', async () => {
  expect((await loopRequests('gho_draft_reviews')).filter(({ url }) => url.includes('/reviews'))).toEqual([]);
}, 60_000);
