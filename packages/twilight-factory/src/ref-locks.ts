import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runFile } from './run-file.js';

// A git process killed without a chance to clean up, by SIGKILL or the OOM killer, leaves its ref lock behind, and
// every later fetch that updates that ref fails on it (#3633). A live update holds its lock for well under a second.
const STALE_MS = 10 * 60_000;

const lockFiles = async (gitDir: string) => {
  const refs = await readdir(path.join(gitDir, 'refs'), { recursive: true }).catch(() => [] as string[]);
  return [...refs.filter(name => name.endsWith('.lock')).map(name => path.join(gitDir, 'refs', name)), path.join(gitDir, 'packed-refs.lock')];
};

export const clearStaleRefLocks = async (cwd: string, now = Date.now()) => {
  const gitDir = (await runFile('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd }).catch(() => ({ stdout: '' }))).stdout.trim();
  if (!gitDir) {
    return;
  }
  const files = await lockFiles(gitDir);
  for (const file of files) {
    const modified = await stat(file).then(
      ({ mtimeMs }) => mtimeMs,
      () => now,
    );
    if (now - modified > STALE_MS) {
      await rm(file, { force: true });
    }
  }
};

// tf's own fetches and pushes take turns (serially, in worktrees.ts). Agents and Kevin run git in the same refs, and
// git gives up when one of them holds or moves a ref the fetch updates.
const FETCHES = 3;
// git also gives up, before it changes anything, while another worktree is half made: its commondir is still empty.
const LOOKS = 100;
const LOOK_MS = 10;

const said = (error: unknown, text: RegExp) => text.test(String((error as { stderr?: string }).stderr));

const again = async <T>(run: () => Promise<T>, fetches: number, looks: number): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (looks > 1 && said(error, /failed to read .*commondir/)) {
      await sleep(LOOK_MS);
      return again(run, fetches, looks - 1);
    }
    if (fetches > 1 && said(error, /cannot lock ref/)) {
      return again(run, fetches - 1, looks);
    }
    throw error;
  }
};

// Runs the git command `args` with `run`: up to three times for a fetch, and for up to a second past a half-made worktree.
export const pastRefLocks = (args: string[], run: () => Promise<string>) => again(run, args[0] === 'fetch' ? FETCHES : 1, LOOKS);
