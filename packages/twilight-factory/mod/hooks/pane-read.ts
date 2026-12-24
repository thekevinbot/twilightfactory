import type { EngineInterface } from 'claude-code';

import { exited } from './failure';
import { originRepo } from './loop';
import type { Failure } from '../types';

// The pane reads tf's loop at /pane, the one read the review site's browser copy draws too, so the two can't drift
// (#2102, #2111). A part the loop couldn't read answers `{ error }`, so the others still draw.

type Part = 'state' | 'settings' | 'agents';

interface Init {
  timeoutMs?: number;
}

// $.http.fetch's own words for an answer that took too long.
const TIMED_OUT = /aborted: no complete answer within/;

const partError = (part: unknown) =>
  typeof part === 'object' && part !== null && !Array.isArray(part) && Object.keys(part).join() === 'error'
    ? String((part as { error: unknown }).error)
    : undefined;

// The loop's socket, as src/loop-socket.ts names it: asked here, not through a `tf pane` process, which cost a node
// start on every read.
const repos = new Map<string, Promise<string | undefined>>();

async function socketOf($: EngineInterface, cwd: string | undefined, suffix = '') {
  if (cwd === undefined) {
    throw new Error('no checkout yet');
  }
  let named = repos.get(cwd);
  if (!named) {
    named = originRepo($, cwd).catch(() => undefined);
    repos.set(cwd, named);
  }
  const repo = await named;
  if (!repo) {
    repos.delete(cwd);
    throw new Error('no GitHub origin');
  }
  const dir = (await $.env.get('XDG_RUNTIME_DIR')) || (await $.env.get('TMPDIR')) || '/tmp';
  return `${dir}/twilightfactory/${repo.replaceAll(/[^A-Za-z0-9]+/g, '-')}${suffix}.sock`;
}

export async function readPane<T>(
  $: EngineInterface,
  key: Part,
  { cwd, session }: { cwd: string | undefined; session?: string },
  init?: Init,
): Promise<{ value?: T; failure?: Failure; detail?: string }> {
  const url = session ? `http://tf/pane?session=${encodeURIComponent(session)}` : 'http://tf/pane';
  const failed = (failure: Failure, detail: string) => {
    $.ui.log(`tf: ${failure}: GET /pane: ${detail}`, { to: 'debug' });
    return { failure, detail };
  };
  let value: Partial<Record<Part, unknown>>;
  try {
    const answer = await $.http.fetch(url, { socketPath: await socketOf($, cwd), ...(init?.timeoutMs ? { timeoutMs: init.timeoutMs } : {}) });
    if (!answer.ok) {
      return failed('crashed', `${answer.status} ${answer.text}`);
    }
    value = JSON.parse(answer.text) as Partial<Record<Part, unknown>>;
  } catch (error_) {
    const detail = error_ instanceof Error ? error_.message : String(error_);
    return failed(TIMED_OUT.test(detail) ? 'timed-out' : 'crashed', detail);
  }
  const part = value[key];
  const error = part === undefined ? `tf's loop serves no ${key}` : partError(part);
  if (error !== undefined) {
    return failed('crashed', `${key}: ${error}`);
  }
  return { value: part as T };
}

// A call to tf's loop on its socket, not through a `tf` process and its node start; undefined when no loop answers.
export async function askLoop($: EngineInterface, cwd: string | undefined, method: 'GET' | 'POST', path: string, init?: Init) {
  try {
    const answer = await $.http.fetch(`http://tf${path}`, { method, socketPath: await socketOf($, cwd), ...init });
    return { status: answer.status, body: JSON.parse(answer.text || '{}') as Record<string, unknown> };
  } catch (error) {
    $.ui.log(`tf: no loop answers ${method} ${path}: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' });
  }
}

// The longest $.http.fetch holds.
const HELD_MS = 10 * 60_000;

// Waits for something the pane shows to change past `seen`: how many changes there have been, or undefined when the loop
// ended or has none to tell.
export async function nextChange($: EngineInterface, cwd: string, seen: number) {
  const answer = await askLoop($, cwd, 'GET', `/changed?seen=${seen}`, { timeoutMs: HELD_MS });
  return answer?.status === 200 ? Number(answer.body.count) : undefined;
}

const PROBE_MS = 2000;

// Whether another session's loop or sync answers, asked without the node start that `tf run` or `tf sync` needs to find out.
export async function runsAlready($: EngineInterface, cwd: string, which: 'loop' | 'sync') {
  try {
    const socketPath = await socketOf($, cwd, which === 'sync' ? '-sync' : '');
    await $.http.fetch('http://tf/active', { socketPath, timeoutMs: PROBE_MS });
    return true;
  } catch {
    return false;
  }
}

// Has tf's loop do something: undefined once it has, else why not.
export async function tellLoop($: EngineInterface, cwd: string | undefined, path: string) {
  const answer = await askLoop($, cwd, 'POST', path);
  if (answer?.status !== 200) {
    return exited($, ['POST', path], { exitCode: answer?.status ?? 0, stderr: String(answer?.body.error ?? 'no loop answers') });
  }
}
