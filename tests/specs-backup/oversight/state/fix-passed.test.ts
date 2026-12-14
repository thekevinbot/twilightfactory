/** tf skips a rerun of main when a fix's own run already tested main's code (#820). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { wiremockEnv } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, startLoop } from '../../../utils/tf.ts';

/** The plain run failed on aaa. main's head bbb has the tree of fix branch fff, whose own run passed, so a rerun would test the same code twice (#498, #820). */
test("It doesn't rerun main when its head is the latest fix's code and that fix's run passed", async () => {
  const cwd = await gitRepo();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('state/fix-passed', undefined, 'gho_state') });
  const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
  expect(JSON.parse(stdout).main.state).toBe('STOP');
});
