import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// git first on a PATH, logging each start, so a spec counts the git processes tf starts and nothing else.
export const countingGit = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-git-'));
  const log = path.join(dir, 'starts.log');
  writeFileSync(log, '');
  const real = execFileSync('sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
  }).trim();
  writeFileSync(
    path.join(dir, 'git'),
    `#!/bin/sh\necho "$*" >> '${log}'\nexec '${real}' "$@"\n`,
  );
  chmodSync(path.join(dir, 'git'), 0o755);
  return {
    PATH: `${dir}:${process.env.PATH}`,
    starts: () => readFileSync(log, 'utf8').split('\n').filter(Boolean),
  };
};

const read = <T>(from: () => T) => {
  try {
    return from();
  } catch {
    // The process ended while it was being read.
  }
};

// The process started in `cwd` with `word` in its command, from /proc.
export const processIn = (cwd: string, word: string) =>
  readdirSync('/proc').find(
    pid =>
      /^\d+$/.test(pid) &&
      read(() => readFileSync(path.join('/proc', pid, 'cmdline'), 'utf8'))
        ?.split('\0')
        .includes(word) &&
      read(() => readlinkSync(path.join('/proc', pid, 'cwd'))) === cwd,
  );

// Each process's parent and resident memory in KB, from /proc.
const processes = () => {
  const all = new Map<number, { parent: number; kb: number }>();
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    let status = '';
    try {
      status = readFileSync(`/proc/${entry}/status`, 'utf8');
    } catch {
      // Exited while being read.
    }
    all.set(Number(entry), {
      parent: Number(/^PPid:\s+(?<pid>\d+)/m.exec(status)?.groups?.pid),
      kb: Number(/^VmRSS:\s+(?<kb>\d+)/m.exec(status)?.groups?.kb ?? 0),
    });
  }
  return all;
};

// The resident memory in MB of `root` and every process under it.
export const treeMb = (root: number) => {
  const all = processes();
  const under = (pid: number | undefined): boolean =>
    pid === root ||
    (pid !== undefined && all.has(pid) && under(all.get(pid)?.parent));
  let kb = 0;
  for (const [pid, { kb: own }] of all) {
    kb += under(pid) ? own : 0;
  }
  return Math.round(kb / 1024);
};
