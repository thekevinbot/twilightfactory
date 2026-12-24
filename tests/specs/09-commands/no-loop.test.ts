/**
 * The commands that ask tf's loop, with no loop running. Only the loop and its sync talk to GitHub (#1159), so a command
 * with nobody to ask says so instead of reading GitHub itself.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { idleGitHub } from '../../utils/github.ts';
import { checkout } from '../../utils/repo.ts';

const repo = 'acme/widgets';

const boot = async () => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const runtime = await mkdtemp(path.join(tmpdir(), 'tf-runtime-'));
  const env = { ...github.env, XDG_RUNTIME_DIR: runtime };
  return { github, tf: (...args: string[]) => runTf(cwd, env, ...args) };
};

let at: Awaited<ReturnType<typeof boot>>;
beforeEach(async () => {
  at = await boot();
}, 60_000);
afterEach(() => at.github.stop(), 60_000);

/** A checkout whose loop never started. */
describe('With no loop running', () => {
  /** Each screen would otherwise spend GitHub calls of its own (#1159). */
  test('tf state, tf status and tf issue list fail and send GitHub nothing', async () => {
    const answers = await Promise.all([
      at.tf('state', '--json'),
      at.tf('status'),
      at.tf('issue', 'list', '--json'),
    ]);
    for (const { code, stderr } of answers) {
      expect(code).toBe(1);
      expect(stderr).toContain('start it with `tf run`');
    }
    expect(await at.github.requests()).toEqual([]);
  });

  /** Each once printed a Node stack trace, with the one useful line lost inside it (#3396). */
  test('every command that only asks the loop says so in one line', async () => {
    const answers = await Promise.all([
      at.tf('state', '--json'),
      at.tf('status'),
      at.tf('issue', 'list', '--json'),
      at.tf('issue', '91', '--json'),
      at.tf('settings', '--json'),
      at.tf('active', '--json'),
      at.tf('run-agent', 'nightly', '--json'),
    ]);
    const said = {
      code: 1,
      stdout: '',
      stderr: "tf: tf's loop did not answer: start it with `tf run`\n",
    };
    expect(answers).toEqual(answers.map(() => said));
  });

  /** A session opened before its loop is up may still act: the mod reads exit 2 as allowed (#1541). */
  test('tf write exits 2 and says no loop answers', async () => {
    expect(await at.tf('write', 'agent', '--session', '1')).toEqual({
      code: 2,
      stdout: '',
      stderr: `tf: no loop answers for ${repo}\n`,
    });
  });

  /** It once ran the specs itself and polled GitHub for the end, a second reader beside the sync (#1873, #1474). */
  test('tf test exits 2, says to start the loop and sends GitHub nothing', async () => {
    const { code, stderr } = await at.tf('test', 'tests/widget.test.ts');
    expect(stderr).toContain('start it with `tf run`');
    expect(code).toBe(2);
    expect(await at.github.requests()).toEqual([]);
  });

  /** It once dispatched with a GitHub client of its own, which took twice as long as asking the loop (#3660). */
  test('tf dispatch fails, says to start the loop and sends GitHub nothing', async () => {
    const { code, stderr } = await at.tf('dispatch', 'plain');
    expect(stderr).toBe(
      "tf: couldn't dispatch: tf's loop did not answer: start it with `tf run`\n",
    );
    expect(code).toBe(1);
    expect(await at.github.requests()).toEqual([]);
  });
});
