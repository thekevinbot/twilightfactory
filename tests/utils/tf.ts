import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal, type Terminal } from 'curtaincall-cli';
import type { TerminalFactory } from 'curtaincall-cli/vitest';
import { afterAll, onTestFinished } from 'vitest';
import { sessionFixtures, sessionLogs, sessionRepos, wiremockEnv } from './wiremock.ts';
import { gitRepo } from './repos.ts';
import { retire } from './loop-retire.ts';
import { handOver, harnessPort, listeners } from './loop-swap.ts';
import { switched } from './wiremock-follow.ts';
import { systemdEnv } from './user-manager.ts';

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

export const startTf = async (terminal: TerminalFactory, { fixture, log = randomUUID(), env = {}, cols, rows, ...options }: StartOptions) => {
  const cwd = options.cwd ?? (await gitRepo());
  const term = terminal(['env', '-C', cwd, ...cli, 'pi'].join(' '), { env: { ...env, ...wiremockEnv(fixture, log, env.GH_TOKEN) }, cols, rows });
  await waitForStatus(term, /\srelease(?: due)?\s*$/);
  await expectTerminal(term.getByText(/⚪\s+checking/)).notToBeVisible({ timeout: 15_000 });
  return { term, log, cwd };
};

// `tf state` and `tf status` ask a loop (#1159). Its socket goes in a runtime folder of the spec's own, so loops of specs
// running at once never find each other's (#1920).

// A loop's own socket folder. Its systemctl reaches the test's user manager, where the spec's session units are.
export const runtimeDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));
  const manager = systemdEnv().XDG_RUNTIME_DIR;
  if (manager) {
    symlinkSync(path.join(manager, 'systemd'), path.join(dir, 'systemd'));
  }
  return dir;
};

// `ticks` counts the ticks a machine has finished, from the loop's own tick lines (#2757). `requests` are the agent
// starts and stops the loop prints for tf's mod, in order, and `tf` runs a tf command against this loop.

export interface AgentRequest {
  kind: 'issue' | 'pr' | 'agent' | 'stop';
  name: string;
  number?: number;
  dir?: string;
}

const requestOf = (line: string): AgentRequest[] => {
  const { verb, json } = /^agent: (?<verb>start|stop) (?<json>\{.*\})$/.exec(line)?.groups ?? {};
  if (json === undefined) {
    return [];
  }
  const body = JSON.parse(json) as { kind: 'issue' | 'pr' | 'agent'; number?: number; name?: string; dir?: string };
  if (verb === 'stop') {
    return [{ kind: 'stop', name: body.name ?? '' }];
  }
  return [{ ...body, name: body.kind === 'agent' ? `agent ${body.name}` : `${body.kind} #${body.number}` }];
};

export const runTf = async ({ fixture, log = randomUUID(), env = {}, ...options }: Omit<StartOptions, 'cols' | 'rows'>) => {
  const cwd = options.cwd ?? (await gitRepo());
  const loopEnv = { ...process.env, XDG_RUNTIME_DIR: runtimeDir(), ...env, ...wiremockEnv(fixture, log, env.GH_TOKEN) };
  const loop = spawn(cli[0], [...cli.slice(1), 'run', '--ticks'], {
    cwd,
    env: loopEnv,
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
  const requests = () => output.split('\n').flatMap(requestOf);
  const tf = (...args: string[]) => execFileSync(cli[0], [...cli.slice(1), ...args], { cwd, env: loopEnv, encoding: 'utf8' });
  return { log, cwd, ticks, requests, tf };
};

export const loopLog = (log: string) => `${log}-loop`;

export const startLoop = <Env extends Record<string, string | undefined>>(cwd: string, env: Env) => {
  const shared = { ...env, XDG_RUNTIME_DIR: runtimeDir() };
  const fixture = sessionFixtures.get(env.GH_TOKEN ?? '');
  const log = sessionLogs.get(env.GH_TOKEN ?? '');
  if (fixture === undefined || log === undefined) {
    return shared;
  }
  const loopEnv = { ...process.env, ...shared, ...wiremockEnv(fixture, loopLog(log), undefined, sessionRepos.get(log) || undefined) };
  const sockets = path.join(shared.XDG_RUNTIME_DIR, 'twilightfactory');
  let port = harnessPort(cwd, sockets);
  // A new loop listens in a runtime folder of its own and shares the port; its socket then replaces the old one, so a
  // read finds one loop or the other, never none (#2415).
  const begin = (previous?: string) => {
    const loopRuntime = previous === undefined ? shared.XDG_RUNTIME_DIR : runtimeDir();
    const portEnv = port === undefined ? {} : { TF_LOOP_PORT: String(port) };
    const live = previous !== undefined && (port === undefined || listeners(port) !== 0);
    const loop = spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env: { ...loopEnv, ...portEnv, XDG_RUNTIME_DIR: loopRuntime }, stdio: 'ignore' });
    const { socket, port: loopPort } = handOver(path.join(loopRuntime, 'twilightfactory'), sockets, previous, port, live);
    port = loopPort;
    return { loop, socket };
  };
  const running = [begin()];
  whenDone(() => {
    for (const { loop } of running) {
      loop.kill('SIGKILL');
    }
  });
  // The loop reads GitHub again only when its watch sees a change, so a spec that moves the loop to a new fixture gets
  // a new loop on it. The old one answers the reads it took, then exits (#1635, #2301).
  switched.set(loopLog(log), () => {
    const old = running.at(-1);
    running.push(begin(old?.socket));
    if (old) {
      void retire(old.loop, old.socket === undefined ? sockets : path.dirname(old.socket));
    }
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
