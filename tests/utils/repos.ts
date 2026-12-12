import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildFixture } from './fixture.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });

// origin names the repo the fixture answers for, but https is off, so a pull fails at once instead of fetching.
export const gitRepo = (repo = 'thekevinscott/twilightfactory') =>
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
export const originRepo = (repo = 'thekevinscott/twilightfactory') =>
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
