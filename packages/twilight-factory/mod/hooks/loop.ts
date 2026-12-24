import type { EngineInterface } from 'claude-code';

import { stderrLine } from './failure';
import { run, spawn } from './home';
import { eachLine } from './notices';

// Kept once read, as the pane asks on every refresh.
const repos = new Map<string, string>();

// The repository as tf names it, read from git so the loop starts even when `tf state` doesn't answer (#724).
export async function originRepo($: EngineInterface, cwd: string) {
  const known = repos.get(cwd);
  if (known) {
    return known;
  }
  const origin = await run($, ['git', 'remote', 'get-url', 'origin'], { cwd });
  const name = /github\.com[:/](?<name>.+?)(?:\.git)?$/.exec(origin.stdout.trim())?.groups?.name;
  if (name) {
    repos.set(cwd, name);
  }
  return name;
}

// This session's Claude Code process, which `tf state` names so its answer says whether this session may write (#1281).
export async function claudeProcess($: EngineInterface) {
  return (await run($, ['sh', '-c', 'echo $PPID'])).stdout.trim();
}

const STDERR_LINES = 100;

// src/loop-socket.ts: another session runs one already, and a sync with no token yet, which the loop is asking for.
const ALREADY_RUNS = 3;
const NO_TOKEN = 4;

// One of tf's processes, as this session's child, so it ends with Claude Code. It exits 0 on new code (#597) and starts
// again. The output ends on one of the exits in `quiet`, and any other exit throws its error's line.
async function* outputOf($: EngineInterface, argv: string[], checkout: string, quiet: number[]) {
  let code: number | null = 0;
  let stderr = '';
  while (code === 0) {
    stderr = '';
    const output = spawn($, { argv, cwd: checkout });
    let next = await output.next();
    while (!next.done) {
      if (next.value.stream === 'stderr') {
        stderr = (stderr + next.value.text).split('\n').slice(-STDERR_LINES).join('\n');
      }
      yield next.value;
      next = await output.next();
    }
    ({ code } = next.value);
  }
  if (code === null || !quiet.includes(code)) {
    throw new Error(stderrLine(stderr, code ?? 1));
  }
}

// Claude Code's loader follows $ only into a function declaration (#1173).
export function loopOutput($: EngineInterface, cli: string, checkout: string) {
  return outputOf($, ['node', cli, 'run', '--pane'], checkout, [ALREADY_RUNS]);
}

// GitHub's one reader, beside the loop: it writes `.twilightfactory/`, which the loop reads.
export async function runSync($: EngineInterface, cli: string, checkout: string, onRead: () => void) {
  await eachLine(outputOf($, ['node', cli, 'sync'], checkout, [ALREADY_RUNS, NO_TOKEN]), line => {
    if (line === 'read GitHub') {
      onRead();
    }
  });
}
