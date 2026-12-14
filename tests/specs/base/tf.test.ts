/**
 * tf on a repository where nothing is happening: main's head has passed its tests and nothing is open. This is the base
 * state; every other spec changes one thing from here.
 */
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { idleGitHub } from '../../utils/github.ts';
import { checkout } from '../../utils/repo.ts';

const machines = ['scheduled', 'agents', 'train', 'pane', 'main', 'state'];

/** Each of tf's machines ticks once, GitHub answers every read, main's machine finds nothing to test, and tf writes nothing. */
test("tf's loop on an idle repository stops and writes nothing to GitHub", async () => {
  const repo = 'acme/widgets';
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const loop = spawn('tf', ['run', '--ticks'], {
    cwd,
    env: {
      ...process.env,
      ...github.env,
      XDG_RUNTIME_DIR: await mkdtemp(path.join(tmpdir(), 'tf-runtime-')),
    },
  });
  let out = '';
  loop.stdout.on('data', chunk => {
    out += chunk;
  });
  try {
    await vi.waitFor(
      () => {
        for (const machine of machines) {
          expect(out).toMatch(new RegExp(`^tick: ${machine} 1$`, 'm'));
        }
      },
      { timeout: 900, interval: 20 },
    );
  } finally {
    loop.kill('SIGKILL');
  }
  expect(out).toMatch(/^main: STOP$/m);
  expect(
    (await github.requests()).map(
      ({ absoluteUrl }) => new URL(absoluteUrl).pathname,
    ),
  ).toContain(`/repos/${repo}/actions/workflows/tests.yml/runs`);
  expect(await github.unanswered()).toEqual([]);
  expect(await github.writes()).toEqual([]);
});
