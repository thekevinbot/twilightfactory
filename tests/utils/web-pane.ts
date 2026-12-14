import { execFile, spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { served } from './serve.ts';

// In a checkout with no GitHub remote, so the site starts without tf's loop behind it.
export const serveWebPane = async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tf-web-pane-'));
  await promisify(execFile)('git', ['init', '-q'], { cwd });
  await writeFile(path.join(cwd, '.twilightfactory.toml'), '[review.server]\nport = 0\n');
  return served(spawn('tf', ['review-server'], { cwd }), 'tf review-server');
};
