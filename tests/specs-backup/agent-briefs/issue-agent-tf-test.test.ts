/**
 * Agents run their specs on GitHub Actions with `tf test`, not on this box, which has run out of memory before (#1704). Read
 * through `tf prompt` (#2370).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { wiremockEnv } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli, startLoop } from '../../utils/tf.ts';

/** The issue agent's task names `tf test` for any spec past its one local red run. */
test("An issue agent's task recommends tf test for specs beyond the red step", async () => {
  const cwd = await gitRepo();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('prompts/issue-and-pr', undefined, 'gho_prompts') });
  const { stdout: prompt } = await promisify(execFile)(cli[0], [...cli.slice(1), 'prompt', 'issue', '12'], { cwd, env, encoding: 'utf8' });
  expect(prompt).toContain('`tf test`');
}, 60_000);
