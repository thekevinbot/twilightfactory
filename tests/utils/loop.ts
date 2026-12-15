import { execFile, spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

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
  let errors = '';
  loop.stderr.on('data', chunk => {
    errors += chunk;
  });
  const stop = () => {
    loop.kill('SIGKILL');
  };
  return {
    env: runtime,
    output: () => output,
    errors: () => errors,
    stop,
    term: () => loop.kill('SIGTERM'),
  };
};

// `tf status`, which asks the loop in `cwd` for its state, as a person or agent reads it. A loop just started answers once its socket is up.
export const tfStatus = async (
  cwd: string,
  env: Record<string, string>,
  ms = 500,
): Promise<string> => {
  try {
    return (
      await promisify(execFile)('tf', ['status'], {
        cwd,
        env: { ...process.env, ...env },
      })
    ).stdout;
  } catch (error) {
    if (ms <= 0) {
      throw error;
    }
    await sleep(25);
    return tfStatus(cwd, env, ms - 25);
  }
};
