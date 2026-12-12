import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal, type Terminal } from 'curtaincall';
import type { TerminalFactory } from 'curtaincall/vitest';
import { launch } from 'test-proxy';
import { afterAll, onTestFinished } from 'vitest';
import { fixturePath, proxy, sessionFixtures } from './proxy.ts';
import { gitRepo } from './repos.ts';

// Inside a test it ends with the test; from a beforeAll, with the file.
const whenDone = (done: () => void | Promise<void>) => {
  try {
    onTestFinished(done);
  } catch {
    afterAll(done);
  }
};

export interface StartOptions {
  fixture: string;
  log?: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
  cwd?: string;
}

export const cli = ['node', fileURLToPath(new URL('../../packages/twilight-factory/dist/cli.js', import.meta.url))];

export const waitForStatus = async (term: Terminal, status: RegExp | string) => {
  await expectTerminal(term.getByText(status)).toBeVisible({ timeout: 15_000 });
  return term;
};

export const startTf = async (terminal: TerminalFactory, { fixture, log, env = {}, cols, rows, ...options }: StartOptions) => {
  const cwd = options.cwd ?? (await gitRepo());
  const session = proxy.session(fixturePath(fixture), log);
  const term = launch(terminal, ['env', '-C', cwd, ...cli, 'pi'], session, { env, cols, rows });
  await waitForStatus(term, /\srelease(?: due)?\s*$/);
  return { term, log: session.id, cwd };
};

// `tf state` and `tf status` ask a loop (#1159). Its socket goes in a runtime folder of the spec's own, so loops of specs
// running at once never find each other's (#1920).

export const runtimeDir = () => mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));

// `ticks` counts the ticks a machine has finished, from the loop's own tick lines (#2757).

export const runTf = async ({ fixture, log, env = {}, ...options }: Omit<StartOptions, 'cols' | 'rows'>) => {
  const cwd = options.cwd ?? (await gitRepo());
  const session = proxy.session(fixturePath(fixture), log);
  const loop = spawn(cli[0], [...cli.slice(1), 'run', '--ticks'], {
    cwd,
    env: { ...process.env, XDG_RUNTIME_DIR: runtimeDir(), ...session.env, ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  loop.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  whenDone(() => {
    loop.kill('SIGKILL');
  });
  const ticks = (machine = 'train') => output.match(new RegExp(`^tick: ${machine} \\d+$`, 'gm'))?.length ?? 0;
  return { log: session.id, cwd, ticks };
};

// A loop in `cwd` on the fixture of `env`'s proxy session. Returns `env` with the runtime folder its socket is in.

export const startLoop = <Env extends Record<string, string | undefined>>(cwd: string, env: Env) => {
  const shared = { ...env, XDG_RUNTIME_DIR: runtimeDir() };
  const fixture = sessionFixtures.get(env.HTTPS_PROXY ?? '');
  if (fixture === undefined) {
    return shared;
  }
  const loop = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env: { ...process.env, ...shared, ...proxy.session(fixture).env }, stdio: 'ignore' });
  whenDone(() => {
    loop.kill('SIGKILL');
  });
  return shared;
};

// Where a loop started with this XDG_RUNTIME_DIR listens for the repo.
export const loopSocket = (runtime: string, repo: string) => path.join(runtime, 'twilightfactory', `${repo.replaceAll(/[^A-Za-z0-9]+/g, '-')}.sock`);

export const askLoop = (runtime: string, repo: string, method: 'GET' | 'POST', pathname: string) =>
  new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    request({ socketPath: loopSocket(runtime, repo), method, path: pathname }, res => {
      let data = '';
      res.on('data', (chunk: Buffer) => {
        data += chunk.toString();
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
    })
      .on('error', reject)
      .end();
  });
