/** A state answer from tf's loop says when its snapshot was built (#1238). The spec reads it with `tf state --json` (#2370). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, startLoop } from '../../../utils/tf.ts';

/** A read may answer with an earlier snapshot, so the answer carries `builtAt` and the screen can tell how old it is (#1238). */
test("tf's loop answers a state read with the time its snapshot was built", async () => {
  const before = Date.now();
  const cwd = await gitRepo();
  const { log } = await wiremockRequests();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('pr-pane/recent', log, 'gho_state_built_at') });
  const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
  const builtAt = Date.parse(String(JSON.parse(stdout).builtAt));
  expect(builtAt).toBeGreaterThanOrEqual(before - 1000);
  expect(builtAt).toBeLessThanOrEqual(Date.now());
}, 30_000);
