/** 02-system/03-fix, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { test } from 'vitest';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';

/**
 * A failed tests run on main starts a fixer on the commit it tested, one fixer at a time (#2464). tf files a `red`
 * issue with `claim` for that commit, and the issue's agent is the fixer. While one fixer's issue is open, the next
 * failure waits for it to land.
 */
describe('reliability/run/main-fixer', () => {
  const started: ChildProcess[] = [];
  afterEach(() => {
    for (const child of started.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const isFiled = ({ method, url }: { method: string; url: string }) =>
    method === 'POST' &&
    url.endsWith('/repos/thekevinscott/twilightfactory/issues');

  const runTf = async (fixture: string, token: string) => {
    const requests = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture, requests.log, token),
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    const child = spawn(cli[0], [...cli.slice(1), 'run'], {
      cwd: await gitRepo(),
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    started.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    return { ...requests, output: () => output };
  };

  /** Main's last run, 7, failed on its head `aaa`, and no fixer is open: tf files the fixer's issue naming that run and commit. */
  test('It files a red claim issue for the commit a failed run on main tested', async () => {
    const requests = await runTf('run/red-main', 'gho_main_fixer');
    const filed = () =>
      requestLog(requests.log)
        .filter(isFiled)
        .map(({ body }) => JSON.parse(body as string));
    await expect.poll(() => filed().length, { timeout: 20_000 }).toBe(1);
    const [issue] = filed();
    expect(issue.labels).toEqual(['red', 'claim']);
    expect(issue.title).toContain('aaa');
    expect(issue.body).toContain(
      'https://github.com/thekevinscott/twilightfactory/actions/runs/7',
    );
  }, 30_000);
});
