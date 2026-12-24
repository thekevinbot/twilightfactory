import { execFile, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

// tf's loop in `cwd`, printing its ticks. `env` carries its runtime folder, so a tf started with it finds this loop.
// Each agent start is answered as the mod answers it, its state file saying working, unless `answers` is false. `cli` is another build's.
export const runLoop = async (
  cwd: string,
  env: Record<string, string>,
  { answers = true, cli }: { answers?: boolean; cli?: string } = {},
) => {
  const runtime = {
    ...env,
    XDG_RUNTIME_DIR:
      env.XDG_RUNTIME_DIR ??
      (await mkdtemp(path.join(tmpdir(), 'tf-runtime-'))),
  };
  const [command, ...args] = cli ? ['node', cli] : ['tf'];
  const loop = spawn(command, [...args, 'run', '--ticks'], {
    cwd,
    env: { ...process.env, ...runtime },
  });
  const exited = new Promise<number | null>(resolve => {
    loop.on('exit', resolve);
  });
  let output = '';
  let answered = 0;
  loop.stdout.on('data', chunk => {
    output += chunk;
    if (!answers) {
      return;
    }
    const requests = [
      ...output.matchAll(/^agent: start (?<request>.*)\n/gm),
    ].slice(answered);
    answered += requests.length;
    for (const [, request] of requests) {
      const { stateFile } = JSON.parse(request ?? '{}') as {
        stateFile: string;
      };
      let state = {};
      try {
        state = JSON.parse(readFileSync(stateFile, 'utf8')) as object;
      } catch {
        // The mod writes none before its first start.
      }
      writeFileSync(
        stateFile,
        `${JSON.stringify({ ...state, state: 'working', pid: process.pid })}\n`,
      );
    }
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
    pid: loop.pid ?? 0,
    // Its exit code, once it has ended by itself.
    exited,
    output: () => output,
    // The agents tf asked the mod to start, in order.
    starts: () =>
      [...output.matchAll(/^agent: start (?<request>.*)$/gm)].map(
        ([, request]) =>
          JSON.parse(request ?? '{}') as {
            kind: string;
            number: number;
            dir: string;
          },
      ),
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
