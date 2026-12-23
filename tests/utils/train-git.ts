import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const git = (cwd: string, ...args: string[]) =>
  dated(cwd, undefined, ...args);

// `git` with its commits dated `at`, when given.
export const dated = (cwd: string, at: Date | undefined, ...args: string[]) =>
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
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: at
        ? {
            ...process.env,
            GIT_AUTHOR_DATE: at.toISOString(),
            GIT_COMMITTER_DATE: at.toISOString(),
          }
        : process.env,
    },
  ).trim();

// A checkout of `repo` under merge = "train", pushing to a bare origin on disk, with one commit per pull request in
// `pulls` on refs/pull/<n>/head. Pull requests in `clash` all edit one file, so any two of them conflict. `committed`
// dates their commits, as when they have waited a while.
export const trainCheckout = async (
  repo: string,
  pulls: number[],
  { clash = [], committed }: { clash?: number[]; committed?: Date } = {},
) => {
  const root = await mkdtemp(path.join(tmpdir(), 'tf-train-'));
  const origin = path.join(root, 'github.com', `${repo}.git`);
  const cwd = path.join(root, 'checkout');
  const marks = path.join(root, 'marks');
  const seconds = Math.floor((committed?.getTime() ?? Date.now()) / 1000);
  const commit = (
    mark: number,
    ref: string,
    message: string,
    file: string,
    text: string,
    from = '',
  ) =>
    `commit ${ref}\nmark :${mark}\ncommitter tf <tf@example.com> ${mark === 1 ? Math.floor(Date.now() / 1000) : seconds} +0000\ndata ${message.length}\n${message}\n${from}M 100644 inline ${file}\ndata ${text.length}\n${text}\n`;
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  // One fast-import and one clone, as a git command per step took up to half of a spec's second.
  execFileSync('git', ['fast-import', '--quiet', `--export-marks=${marks}`], {
    cwd: origin,
    input: [
      commit(
        1,
        'refs/heads/main',
        'trains',
        '.twilightfactory.toml',
        'merge = "train"\n',
      ),
      ...pulls.map((pull, index) =>
        commit(
          index + 2,
          `refs/pull/${pull}/head`,
          `pull request ${pull}`,
          clash.includes(pull) ? 'clash.txt' : `pr-${pull}.txt`,
          `${pull}\n`,
          'from :1\n',
        ),
      ),
    ].join(''),
  });
  git(root, 'clone', '-q', origin, cwd);
  // No upstream for main, as in a checkout made with init.
  await writeFile(
    path.join(cwd, '.git/config'),
    `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
  );
  const shas = new Map(
    (await readFile(marks, 'utf8'))
      .trim()
      .split('\n')
      .map(line => line.split(' '))
      .map(([mark, sha]) => [Number(mark?.slice(1)), sha ?? '']),
  );
  const main = shas.get(1) ?? '';
  const heads = new Map(
    pulls.map((pull, index) => [pull, shas.get(index + 2) ?? '']),
  );
  const branch = (name: string) => {
    try {
      return git(origin, 'rev-parse', '--verify', '-q', `refs/heads/${name}`);
    } catch {
      return '';
    }
  };
  // The trains on origin other than `train`: fix trains and next trains.
  const otherTrains = () =>
    git(
      origin,
      'for-each-ref',
      '--format=%(refname:lstrip=2)',
      'refs/heads/train-*',
    )
      .split('\n')
      .filter(Boolean);
  // Origin's `name` once tf has pushed it, or '' after `ms`.
  const pushed = async (name: string, ms: number) => {
    const deadline = Date.now() + ms;
    while (!branch(name) && Date.now() < deadline) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    return branch(name);
  };
  return { repo, cwd, origin, main, heads, branch, pushed, otherTrains };
};

// Long ago, so tf's own rebuild on the same main never shares a train's sha.
const PAST = new Date('2026-01-01T00:00:00Z');

// A train or fix train already built and pushed to `name` on origin, as tf builds one: `base` with each head merged in, --no-ff.
export const pushTrain = (
  cwd: string,
  base: string,
  heads: Map<number, string>,
  name = 'train',
) => {
  git(cwd, 'checkout', '-q', '--detach', base);
  for (const [pull, head] of heads) {
    dated(
      cwd,
      PAST,
      'merge',
      '-q',
      '--no-ff',
      '-m',
      name === 'train'
        ? `Train: pull request #${pull} from issue-${pull}`
        : `Fix train: pull request #${pull}`,
      head,
    );
  }
  git(cwd, 'push', '-q', '--force', 'origin', `HEAD:refs/heads/${name}`);
  const sha = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'main');
  return sha;
};

// A new commit on top of `base`, pushed to `ref` on origin: a rider's push, or main moving when `ref` is refs/heads/main.
export const pushCommit = async (
  cwd: string,
  base: string,
  ref: string,
  file: string,
) => {
  git(cwd, 'checkout', '-q', '--detach', base);
  await writeFile(path.join(cwd, file), `${ref} ${Date.now()}\n`);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `edit ${file} for ${ref}`);
  git(cwd, 'push', '-q', '--force', 'origin', `HEAD:${ref}`);
  const sha = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'main');
  git(cwd, 'fetch', '-q', 'origin');
  return sha;
};

// Lands `head` on origin's main with a merge commit, as GitHub lands a train's pull request. Returns main's new head.
export const land = (cwd: string, head: string, message: string) => {
  git(cwd, 'fetch', '-q', 'origin', 'main');
  git(cwd, 'checkout', '-q', '--detach', 'origin/main');
  git(cwd, 'merge', '-q', '--no-ff', '-m', message, head);
  git(cwd, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  const sha = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'main');
  git(cwd, 'fetch', '-q', 'origin');
  return sha;
};

// A pull request's head committed `minutes` ago on `base`, pushed to refs/pull/<n>/head: tf counts how long a pull
// request has waited from that commit time.
export const pullAt = async (
  cwd: string,
  base: string,
  pull: number,
  minutes: number,
) => {
  git(cwd, 'checkout', '-q', '--detach', base);
  await writeFile(path.join(cwd, `pr-${pull}.txt`), `${pull}\n`);
  git(cwd, 'add', `pr-${pull}.txt`);
  dated(
    cwd,
    new Date(Date.now() - minutes * 60_000),
    'commit',
    '-q',
    '-m',
    `pull request ${pull}`,
  );
  git(cwd, 'push', '-q', 'origin', `HEAD:refs/pull/${pull}/head`);
  const sha = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'main');
  return sha;
};
