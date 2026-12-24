/**
 * A tests run on GitHub Actions posts how far it got as a check run, and names its flaky tests in its log. tf reads
 * both: the first for the pane and the system tab (#1025, #2725), the second to file a bug per flaky test (#3541).
 * This runs a small suite the way the workflow does, with GitHub played by WireMock.
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { admin, idleGitHub } from '../../utils/github.ts';

const root = join(import.meta.dirname, '../../..');
const repo = 'acme/widgets';
const head = 'a'.repeat(40);

const runSuite = (cwd: string) =>
  new Promise<string>(resolve => {
    execFile(
      join(root, 'node_modules/.bin/vitest'),
      [
        'run',
        '--root',
        join(root, 'tests/fixtures/ci-progress'),
        '--reporter=default',
        `--reporter=${join(root, 'tests/utils/progress-reporter.ts')}`,
      ],
      { cwd },
      (_error, stdout) => resolve(stdout),
    );
  });

/** One suite of three tests: one passes, one fails, and one fails and then passes on its retry. */
describe('A tests run on GitHub Actions', () => {
  let github: Awaited<ReturnType<typeof idleGitHub>>;
  let poster: ChildProcess | undefined;
  let log = '';

  beforeAll(async () => {
    github = await idleGitHub(repo, head);
    await admin('mappings', {
      method: 'POST',
      body: JSON.stringify({
        priority: 1,
        metadata: { token: github.token },
        request: {
          method: 'ANY',
          urlPathPattern: `/repos/${repo}/check-runs(/77)?`,
          headers: { Authorization: { contains: github.token } },
        },
        response: { status: 201, jsonBody: { id: 77 } },
      }),
    });
    const cwd = await mkdtemp(join(tmpdir(), 'ci-progress-'));
    poster = spawn(
      'node',
      [
        join(root, '.github/scripts/tests-progress.mjs'),
        'tests-progress/progress.json',
      ],
      {
        cwd,
        env: {
          ...process.env,
          GITHUB_TOKEN: github.token,
          GITHUB_REPOSITORY: repo,
          GITHUB_SHA: 'b'.repeat(40),
          PROGRESS_SHA: head,
        },
      },
    );
    const exited = once(poster, 'exit');
    log = await runSuite(cwd);
    poster.kill('SIGTERM');
    await exited;
  }, 60_000);

  afterAll(async () => {
    poster?.kill('SIGKILL');
    await github?.stop();
  });

  /**
   * The check run sits on the train's head, where tf looks, and not on the merge commit GitHub runs. Its title counts
   * the tests, and its summary names each failed one with its message. It once said 0/0 for every run (#3396).
   */
  test('It ends with a check run that counts its tests and names the failed one', async () => {
    const posts = (await github.requests()).map(({ body }) => JSON.parse(body));
    expect(posts[0]).toMatchObject({ name: 'tests progress', head_sha: head });
    expect(posts.at(-1)).toMatchObject({
      status: 'completed',
      conclusion: 'failure',
      output: {
        title: '3/3',
        summary: 'A suite > fails\n  Error: the server is down',
      },
    });
  });

  /** A retry hides a flaky test from the run's result, so the log has to name it, with the error of its first try. */
  test('It names the test that passed on a retry in its log', () => {
    expect(log).toContain(
      'FLAKY suite.test.ts > A suite > passes on its second try\nError: too slow\n',
    );
    expect(log.match(/^FLAKY /gm)).toHaveLength(1);
  });
});
