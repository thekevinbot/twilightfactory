/** `tf sync` is GitHub's one reader for a repository, so a second Claude Code session costs no more of the rate limit. */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { timeLeft } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const HOOK_MS = 60_000;

/** One is up: it has read GitHub once and written the store. */
describe('A second tf sync', () => {
  const running: ChildProcess[] = [];
  let github: Awaited<ReturnType<typeof idleGitHub>>;
  let start: () => { child: ChildProcess; errors: () => string };

  beforeEach(async () => {
    const { cwd, sha } = await checkout(repo);
    github = await idleGitHub(repo, sha);
    const runtime = await mkdtemp(path.join(tmpdir(), 'tf-sync-'));
    start = () => {
      const child = spawn('tf', ['sync'], {
        cwd,
        env: { ...process.env, ...github.env, XDG_RUNTIME_DIR: runtime },
      });
      let errors = '';
      child.stderr.on('data', chunk => {
        errors += chunk;
      });
      running.push(child);
      return { child, errors: () => errors };
    };
    start();
    await vi.waitFor(
      () => {
        if (!existsSync(path.join(cwd, '.twilightfactory/sync.json'))) {
          throw new Error('the first sync has not read GitHub yet');
        }
      },
      { timeout: HOOK_MS / 2, interval: 20 },
    );
  }, HOOK_MS);
  afterEach(async () => {
    for (const child of running.splice(0)) {
      child.kill('SIGKILL');
    }
    await github.stop();
  });

  /** Two would each poll GitHub, and the second would take the socket tf asks the first on. */
  test('gives way to the one that runs', async () => {
    const { child, errors } = start();
    await expect
      .poll(() => child.exitCode !== null, {
        interval: 10,
        timeout: timeLeft(),
      })
      .toBe(true);
    expect(errors()).toContain(`a sync for ${repo} already runs`);
  });
});
