import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// A checkout of `repo` on GitHub with one commit on main, which origin/main also points at.
export const checkout = async (repo: string) => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tf-repo-'));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    ).trim();
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', `https://github.com/${repo}.git`);
  git('commit', '-q', '--allow-empty', '-m', 'init');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { cwd, sha: git('rev-parse', 'HEAD') };
};

// A second commit in `cwd` with the same tree as main's head, as a fix branch whose code main now has.
export const sameTree = (cwd: string) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=tf',
      '-c',
      'user.email=tf@example.com',
      'commit-tree',
      'HEAD^{tree}',
      '-p',
      'HEAD',
      '-m',
      'fix',
    ],
    { cwd, encoding: 'utf8' },
  ).trim();
