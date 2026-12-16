import { execFile, spawn } from 'node:child_process';
import { appendFile, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { served } from './serve.ts';

// With no checkout given, one with no GitHub remote, so the site starts without tf's loop behind it.
export const serveWebPane = async ({
  cwd,
  env = {},
}: {
  cwd?: string;
  env?: Record<string, string>;
} = {}) => {
  const dir = cwd ?? (await mkdtemp(path.join(tmpdir(), 'tf-web-pane-')));
  if (!cwd) {
    await promisify(execFile)('git', ['init', '-q'], { cwd: dir });
  }
  const settings = path.join(dir, '.twilightfactory.toml');
  if (
    !(await readFile(settings, 'utf8').catch(() => '')).includes(
      '[review.server]',
    )
  ) {
    await appendFile(settings, '\n[review.server]\nport = 0\n');
  }
  return served(
    spawn('tf', ['review-server'], {
      cwd: dir,
      env: { ...process.env, ...env },
    }),
    'tf review-server',
  );
};
