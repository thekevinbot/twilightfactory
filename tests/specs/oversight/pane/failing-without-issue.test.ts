/** The pane's label for `main` when it fails (#1576). Read from `tf state --json` (#2370). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { wiremockEnv } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, startLoop } from '../../../utils/tf.ts';

/** Main failed and no failing-main issue is open, so nothing is fixing it. The label says only failing, not fixing (#1576). */
test('Main failing with no failing-main issue open does not read as fixing', async () => {
  const cwd = await gitRepo();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('state/red', undefined, 'gho_failing') });
  const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
  const { label } = JSON.parse(stdout).main;
  expect(label).not.toMatch(/fixing/);
  expect(label).toBe('failing');
}, 60_000);
