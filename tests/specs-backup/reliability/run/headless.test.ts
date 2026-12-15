/**
 * `tf run` is tf's loop with no screen: no terminal, no Pi (#542). It prints its state as plain lines for the journal.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { afterEach, expect, test } from 'vitest';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, runtimeDir } from '../../../utils/tf.ts';

const started: ChildProcess[] = [];
afterEach(() => {
  for (const child of started.splice(0)) {
    child.kill('SIGKILL');
  }
});

// `tf run` is tf's loop with no screen: no terminal, no Pi.
const run = async (fixture: string) => {
  const requests = await wiremockRequests();
  const env = { ...process.env, ...wiremockEnv(fixture, requests.log, 'gho_run'), XDG_RUNTIME_DIR: runtimeDir() };
  const child = spawn(cli[0], [...cli.slice(1), 'run'], { cwd: await gitRepo(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  started.push(child);
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  return { requests, output: () => output };
};

const isDispatch = ({ method, url }: { method: string; url: string }) => method === 'POST' && url.endsWith('/actions/workflows/tests.yml/dispatches');

/** A plain run in progress prints as `main: STOP` with the kind of run, so the journal says why nothing was dispatched. */
test('It prints the state of a run in progress', async () => {
  const { output } = await run('pr-pane/recent');
  await expect.poll(output, { timeout: 15_000 }).toMatch(/^main: STOP \(plain run in progress\)$/m);
});

/** Notices get their own `notice:` prefix, so readers of the journal can tell them from state lines. */
test('It prints each notice after notice:, apart from the state lines', async () => {
  const { output } = await run('notices/merged');
  await expect.poll(output, { timeout: 15_000 }).toMatch(/^notice: did not pull main: /m);
});
