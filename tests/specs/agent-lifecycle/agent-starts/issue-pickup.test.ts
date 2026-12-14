/**
 * Which open issues tf starts an agent on: a claimed one, or with auto-pickup on any open one, but never one labeled
 * icebox or blocked by an open issue (#2377). The spec reads from `tf run`'s output which agents tf asks its mod to
 * start.
 */
import { expect, test, vi } from 'vitest';
import { wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { runTf } from '../../../utils/tf.ts';

// #91 is claimed, #92 claimed and iceboxed, #93 claimed and blocked by #94, and #94 and #96 have no labels.
const FIXTURE = 'agent-starts/issue-list';
// Enough of the loop's polls, each one read of the issue list, for any agent tf would start to have started.
const READS = 6;

const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

const names = (agents: Awaited<ReturnType<typeof runTf>>) =>
  [...new Set(agents.requests().flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])))].sort();

const listReads = (log: string) => requestLog(log).filter(({ url }) => url.includes('/twilightfactory/issues?')).length;

const afterReads = async (log: string) => {
  const seen = listReads(log);
  await vi.waitFor(
    () => {
      if (listReads(log) < seen + READS) {
        throw new Error('the loop has not polled enough yet');
      }
    },
    { timeout: 20_000, interval: 200 },
  );
};

/**
 * With auto-pickup off, only the claimed issue that is neither iceboxed nor blocked gets an agent. Unclaimed issues wait
 * for a claim.
 */
test('With auto-pickup off, only a claimed issue that is neither iceboxed nor blocked gets an agent', async () => {
  const { log } = await wiremockRequests();
  const agents = await runTf({ fixture: FIXTURE, log, env: { ...EVERY, GH_TOKEN: 'gho_pickup_off' } });
  await vi.waitFor(() => expect(names(agents)).toEqual(['issue #91']), { timeout: 20_000, interval: 200 });
  await afterReads(log);
  expect(names(agents)).toEqual(['issue #91']);
}, 60_000);

/**
 * Turning auto-pickup on with `tf set` while the loop runs starts an agent on every open issue without a claim, except
 * the iceboxed and the blocked ones.
 */
test('With auto-pickup on, every open issue gets an agent except the iceboxed and the blocked one', async () => {
  const { log } = await wiremockRequests();
  const agents = await runTf({ fixture: FIXTURE, log, env: { ...EVERY, GH_TOKEN: 'gho_pickup_on' } });
  await vi.waitFor(() => expect(names(agents)).toEqual(['issue #91']), { timeout: 20_000, interval: 200 });
  agents.tf('set', 'auto-pickup', 'true');
  await vi.waitFor(() => expect(names(agents)).toEqual(['issue #91', 'issue #94', 'issue #96']), { timeout: 20_000, interval: 200 });
  await afterReads(log);
  expect(names(agents)).toEqual(['issue #91', 'issue #94', 'issue #96']);
}, 60_000);
