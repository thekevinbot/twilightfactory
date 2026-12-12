import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal, type Terminal } from 'curtaincall';
import type { TerminalFactory } from 'curtaincall/vitest';
import { launch, type Mode, startProxy } from 'test-proxy';
import { afterAll, onTestFinished } from 'vitest';
import { buildFixture } from './fixture.ts';

interface StartOptions {
  fixture: string;
  log?: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
  cwd?: string;
}

const cli = ['node', fileURLToPath(new URL('../../packages/twilight-factory/dist/cli.js', import.meta.url))];

const proxy = await startProxy({
  mode: (process.env.NETWORK ?? 'replay') as Mode,
  recordings: fileURLToPath(new URL('../docker/recordings', import.meta.url)),
});
afterAll(() => proxy.stop());

// Inside a test it ends with the test; from a beforeAll, with the file.
const whenDone = (done: () => void | Promise<void>) => {
  try {
    onTestFinished(done);
  } catch {
    afterAll(done);
  }
};

const fixtures = (fixture: string) => (path.isAbsolute(fixture) ? fixture : fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url)));

// Each proxy env's fixture, so a loop started on that env answers from the same one.
const sessionFixtures = new Map<string, string>();

const proxyEnv = (fixture: string, log?: string) => {
  const { env } = proxy.session(fixtures(fixture), log);
  sessionFixtures.set(env.HTTPS_PROXY ?? '', fixtures(fixture));
  return env;
};

const proxySession = (fixture: string) => proxy.session(fixtures(fixture));

const waitForStatus = async (term: Terminal, status: RegExp | string) => {
  await expectTerminal(term.getByText(status)).toBeVisible({ timeout: 15_000 });
  return term;
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });

// origin names the repo the fixture answers for, but https is off, so a pull fails at once instead of fetching.
const gitRepo = (repo = 'thekevinscott/twilightfactory') =>
  buildFixture('gitRepo', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-repo-'));
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'protocol.https.allow', 'never');
    git(dir, 'remote', 'add', 'origin', `https://github.com/${repo}.git`);
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return dir;
  });

// origin is a bare repo whose path ends in github.com/<repo>.git, so tf reads the same repo name from it as from GitHub's URL.
const originRepo = (repo = 'thekevinscott/twilightfactory') =>
  buildFixture('originRepo', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tf-origin-'));
    const origin = path.join(root, 'github.com', `${repo}.git`);
    const cwd = path.join(root, 'checkout');
    mkdirSync(origin, { recursive: true });
    mkdirSync(cwd);
    git(origin, 'init', '-q', '--bare', '-b', 'main');
    git(cwd, 'init', '-q', '-b', 'main');
    git(cwd, 'remote', 'add', 'origin', origin);
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(cwd, 'fetch', '-q', 'origin');
    return { cwd, origin };
  });

const startTf = async (terminal: TerminalFactory, { fixture, log, env = {}, cols, rows, ...options }: StartOptions) => {
  const cwd = options.cwd ?? (await gitRepo());
  const session = proxy.session(fixtures(fixture), log);
  const term = launch(terminal, ['env', '-C', cwd, ...cli, 'pi'], session, { env, cols, rows });
  await waitForStatus(term, /\srelease(?: due)?\s*$/);
  return { term, log: session.id, cwd };
};

// `tf state` and `tf status` ask a loop (#1159). Its socket goes in a runtime folder of the spec's own, so loops of specs
// running at once never find each other's (#1920).
const runtimeDir = () => mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));

// `ticks` counts the ticks a machine has finished, from the loop's own tick lines (#2757).
const runTf = async ({ fixture, log, env = {}, ...options }: Omit<StartOptions, 'cols' | 'rows'>) => {
  const cwd = options.cwd ?? (await gitRepo());
  const session = proxy.session(fixtures(fixture), log);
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
const startLoop = <Env extends Record<string, string | undefined>>(cwd: string, env: Env) => {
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

const requestLog = (log: string) => proxy.session(undefined, log).requests;

const proxyRequests = async () => {
  const session = proxy.session();
  return { log: session.id, next: session.next };
};

const helpers = { cli, gitRepo, originRepo, proxyEnv, proxySession, startTf, runTf, startLoop, waitForStatus, requestLog, proxyRequests, runtimeDir, whenDone };
Object.assign(globalThis, helpers);

declare global {
  var cli: typeof helpers.cli;
  var gitRepo: typeof helpers.gitRepo;
  var originRepo: typeof helpers.originRepo;
  var proxyEnv: typeof helpers.proxyEnv;
  var proxySession: typeof helpers.proxySession;
  var startTf: typeof helpers.startTf;
  var runTf: typeof helpers.runTf;
  var startLoop: typeof helpers.startLoop;
  var waitForStatus: typeof helpers.waitForStatus;
  var requestLog: typeof helpers.requestLog;
  var proxyRequests: typeof helpers.proxyRequests;
  var runtimeDir: typeof helpers.runtimeDir;
  var whenDone: typeof helpers.whenDone;
}
