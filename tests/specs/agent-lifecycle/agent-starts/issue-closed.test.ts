/**
 * Closing an issue stops the agent working on it, so no agent keeps spending turns on work nobody wants any more (#2377).
 * The spec reads from `tf run`'s output which agents tf asks its mod to start and stop.
 */
import { expect, test, vi } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { runTf } from '../../../utils/tf.ts';

const EVERY = { TF_WATCH_MS: '500', TF_REFRESH_MS: '500', TF_POLL_MS: '500' };

/**
 * #91 is open and labeled claim, so tf starts its agent with a task that names the issue. Then GitHub reports #91 closed,
 * and tf stops that agent.
 */
test.skip('Closing an issue stops the agent working on it', async () => {
  const { log } = await wiremockRequests();
  const { requests, tf } = await runTf({ fixture: 'agent-starts/claimed-issue', log, env: { ...EVERY, GH_TOKEN: 'gho_issue_closed' } });
  const started = () => [...new Set(requests().flatMap(({ kind, name }) => (kind === 'stop' ? [] : [name])))];
  await vi.waitFor(() => expect(started()).toEqual(['issue #91']), { timeout: 20_000, interval: 200 });
  expect(tf('prompt', 'issue', '91')).toContain('https://github.com/thekevinscott/twilightfactory/issues/91');
  wiremockEnv('agent-starts/closed-issue', log);
  await vi.waitFor(() => expect(requests()).toContainEqual({ kind: 'stop', name: 'issue #91' }), { timeout: 20_000, interval: 200 });
  const own = requests().filter(({ name }) => name === 'issue #91');
  expect(own.at(-1)?.kind).toBe('stop');
}, 60_000);
