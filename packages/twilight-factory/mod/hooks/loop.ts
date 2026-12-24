import type { EngineInterface } from 'claude-code';

import { stderrLine } from './failure';
import { run, spawn } from './home';

// The repository as tf names it, read from git so the loop starts even when `tf state` doesn't answer (#724).
export async function originRepo($: EngineInterface, cwd: string) {
  const origin = await run($, ['git', 'remote', 'get-url', 'origin'], { cwd });
  return /github\.com[:/](?<name>.+?)(?:\.git)?$/.exec(origin.stdout.trim())?.groups?.name;
}

// This session's Claude Code process, which `tf state` names so its answer says whether this session may write (#1281).
export async function claudeProcess($: EngineInterface) {
  return (await run($, ['sh', '-c', 'echo $PPID'])).stdout.trim();
}

const STDERR_LINES = 100;

// Another session's loop runs (src/loop-socket.ts).
const ALREADY_RUNS = 3;

// tf's loop is this session's child, so it ends with Claude Code. It exits 0 on new code (#597) and starts again. The
// output ends when another session's loop runs, and any other exit throws its error's line.
export async function* loopOutput($: EngineInterface, cli: string, checkout: string) {
  let code: number | null = 0;
  let stderr = '';
  while (code === 0) {
    stderr = '';
    const output = spawn($, { argv: ['node', cli, 'run', '--pane'], cwd: checkout });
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
  if (code === ALREADY_RUNS) {
    return;
  }
  throw new Error(stderrLine(stderr, code ?? 1));
}

// GitHub's one reader, beside the loop: it writes `.twilightfactory/`, which the loop reads.
export async function runSync($: EngineInterface, cli: string, checkout: string) {
  let code: number | null = 0;
  while (code === 0) {
    const output = spawn($, { argv: ['node', cli, 'sync'], cwd: checkout });
    let next = await output.next();
    while (!next.done) {
      next = await output.next();
    }
    ({ code } = next.value);
  }
}
