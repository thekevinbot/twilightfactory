import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

// tf's loop in `cwd`, printing its ticks. `env` carries its runtime folder, so a tf started with it finds this loop.
export const runLoop = async (cwd: string, env: Record<string, string>) => {
  const runtime = {
    ...env,
    XDG_RUNTIME_DIR: await mkdtemp(path.join(tmpdir(), 'tf-runtime-')),
  };
  const loop = spawn('tf', ['run', '--ticks'], {
    cwd,
    env: { ...process.env, ...runtime },
  });
  let output = '';
  loop.stdout.on('data', chunk => {
    output += chunk;
  });
  onTestFinished(() => {
    loop.kill('SIGKILL');
  });
  return { env: runtime, output: () => output };
};
