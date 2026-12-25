import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { polled } from './until.ts';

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
      // stderr too, so a failure says why.
      stdio: 'pipe',
      env: at
        ? {
            ...process.env,
            GIT_AUTHOR_DATE: at.toISOString(),
            GIT_COMMITTER_DATE: at.toISOString(),
          }
        : process.env,
    },
  ).trim();

// A checkout of `repo` under merge = "train" with one commit on main, pushing to a bare origin on disk.
const newCheckout = async (repo: string) => {
  const root = await mkdtemp(path.join(tmpdir(), 'tf-train-'));
  const origin = path.join(root, 'github.com', `${repo}.git`);
  const cwd = path.join(root, 'checkout');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  const [main = ''] = importCommits(origin, [
    {
      ref: 'refs/heads/main',
      message: 'trains',
      files: { '.twilightfactory.toml': 'merge = "train"\n' },
    },
  ]);
  git(root, 'clone', '-q', origin, cwd);
  // No upstream for main, as in a checkout made with init.
  await writeFile(
    path.join(cwd, '.git/config'),
    `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
  );
  // Commits made on origin are in the checkout at once, with no fetch.
  await writeFile(
    path.join(cwd, '.git/objects/info/alternates'),
    `${path.join(origin, 'objects')}\n`,
  );
  origins.set(cwd, origin);
  return { repo, origin, cwd, main };
};

// Each checkout's origin, and every file in each commit made here, so merging two of them needs no git.
const origins = new Map<string, string>();
const trees = new Map<string, Record<string, string>>();

interface NewCommit {
  ref: string;
  message: string;
  files: Record<string, string>;
  // Its parent. A commit with none follows the one before it on `ref`.
  from?: string | undefined;
  merge?: string;
}

// Makes commits on `origin` in one fast-import, as a git command per step took up to half of a spec's second.
const importCommits = (
  origin: string,
  commits: NewCommit[],
  at = new Date(),
) => {
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const shas = execFileSync('git', ['fast-import', '--quiet', '--force'], {
    cwd: origin,
    encoding: 'utf8',
    input: commits
      .map(({ ref, message, files, from, merge }, index) =>
        [
          `commit ${ref}\nmark :${index + 1}\n`,
          `committer tf <tf@example.com> ${Math.floor(at.getTime() / 1000)} +0000\n`,
          data(message),
          from ? `from ${from}\n` : '',
          merge ? `merge ${merge}\n` : '',
          ...Object.entries(files).map(
            ([file, text]) => `M 100644 inline ${file}\n${data(text)}`,
          ),
          `\nget-mark :${index + 1}\n`,
        ].join(''),
      )
      .join(''),
  })
    .trim()
    .split('\n');
  const tips = new Map<string, string>();
  for (const [index, { ref, files, from }] of commits.entries()) {
    const parent = from ?? tips.get(ref) ?? '';
    const sha = shas[index] ?? '';
    trees.set(sha, { ...trees.get(parent), ...files });
    tips.set(ref, sha);
  }
  return shas;
};

const treeOf = (sha: string) => {
  const tree = trees.get(sha);
  if (!tree) {
    throw new Error(`${sha} was not made by these helpers`);
  }
  return tree;
};

// Origin of the checkout `cwd`, whose copy of origin's `ref` moves to `sha`, as a push or a fetch moves it.
const originOf = (cwd: string) => origins.get(cwd) ?? '';
const track = (cwd: string, ref: string, sha: string) => {
  if (ref.startsWith('refs/heads/')) {
    const file = path.join(
      cwd,
      '.git/refs/remotes/origin',
      ref.slice('refs/heads/'.length),
    );
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${sha}\n`);
  }
  return sha;
};

// The checkout a warm loop waits in (train.ts), for the next trainCheckout to take.
let warm: Awaited<ReturnType<typeof newCheckout>> | undefined;
export const warmCheckout = async (repo: string) => {
  warm = await newCheckout(repo);
  return warm;
};

// A checkout of `repo` under merge = "train", with one commit per pull request in `pulls` on refs/pull/<n>/head. Pull
// requests in `clash` all edit one file, so any two of them conflict. `committed` dates their commits, as when they have
// waited a while.
export const trainCheckout = async (
  repo: string,
  pulls: number[],
  { clash = [], committed }: { clash?: number[]; committed?: Date } = {},
) => {
  const taken = warm?.repo === repo ? warm : undefined;
  warm = undefined;
  const { origin, cwd, main } = taken ?? (await newCheckout(repo));
  const shas =
    pulls.length > 0
      ? importCommits(
          origin,
          pulls.map(pull => ({
            ref: `refs/pull/${pull}/head`,
            message: `pull request ${pull}`,
            files: {
              [clash.includes(pull) ? 'clash.txt' : `pr-${pull}.txt`]:
                `${pull}\n`,
            },
            from: main,
          })),
          committed,
        )
      : [];
  const heads = new Map(pulls.map((pull, index) => [pull, shas[index] ?? '']));
  // From the ref's file, as a git process each look slows the loop it waits on.
  const branch = (name: string) => {
    try {
      return readFileSync(path.join(origin, 'refs/heads', name), 'utf8').trim();
    } catch {
      return '';
    }
  };
  // The trains on origin other than `train`: fix trains and next trains.
  const otherTrains = () =>
    readdirSync(path.join(origin, 'refs/heads')).filter(name =>
      name.startsWith('train-'),
    );
  // Origin's `name` once tf has pushed it, or '' after `ms`.
  const pushed = (name: string, ms?: number) =>
    polled(() => branch(name), Boolean, ms);
  return { repo, cwd, origin, main, heads, branch, pushed, otherTrains };
};

// Each pull request's branch issue-<n> on origin, so tf can make its agent's worktree on it.
export const pushHeads = (cwd: string, heads: Map<number, string>) => {
  for (const [pull, sha] of heads) {
    const ref = `refs/heads/issue-${pull}`;
    writeFileSync(path.join(originOf(cwd), ref), `${sha}\n`);
    track(cwd, ref, sha);
  }
};

interface Merge {
  ref: string;
  base: string;
  head: string;
  message?: string;
}

// Merges `head` into `base` on origin's `ref`, as an agent merges main into its pull request. Returns the merge.
export const pushMerge = (
  cwd: string,
  { ref, base, head, message = `Merge ${head} into ${ref}` }: Merge,
) => {
  const [sha = ''] = importCommits(originOf(cwd), [
    { ref, message, files: treeOf(head), from: base, merge: head },
  ]);
  return track(cwd, ref, sha);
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
  const ref = `refs/heads/${name}`;
  if (heads.size === 0) {
    git(originOf(cwd), 'update-ref', ref, base);
    return track(cwd, ref, base);
  }
  const shas = importCommits(
    originOf(cwd),
    [...heads].map(([pull, head], index) => ({
      ref,
      message:
        name === 'train'
          ? `Train: pull request #${pull} from issue-${pull}`
          : `Fix train: pull request #${pull}`,
      files: treeOf(head),
      merge: head,
      from: index === 0 ? base : undefined,
    })),
    PAST,
  );
  return track(cwd, ref, shas.at(-1) ?? '');
};

// A new commit on top of `base`, pushed to `ref` on origin: a rider's push, or main moving when `ref` is refs/heads/main.
export const pushCommit = (
  cwd: string,
  base: string,
  ref: string,
  file: string,
) => {
  const [sha = ''] = importCommits(originOf(cwd), [
    {
      ref,
      message: `edit ${file} for ${ref}`,
      files: { [file]: `${ref} ${Date.now()}\n` },
      from: base,
    },
  ]);
  return track(cwd, ref, sha);
};

// Lands `head` on origin's main with a merge commit, as GitHub lands a train's pull request. Returns main's new head.
export const land = (cwd: string, head: string, message: string) => {
  const ref = 'refs/heads/main';
  const base = git(originOf(cwd), 'rev-parse', ref);
  return pushMerge(cwd, { ref, base, head, message });
};

// A pull request's head committed `minutes` ago on `base`, pushed to refs/pull/<n>/head: tf counts how long a pull
// request has waited from that commit time.
export const pullAt = (
  cwd: string,
  base: string,
  pull: number,
  minutes: number,
) => {
  const [sha = ''] = importCommits(
    originOf(cwd),
    [
      {
        ref: `refs/pull/${pull}/head`,
        message: `pull request ${pull}`,
        files: { [`pr-${pull}.txt`]: `${pull}\n` },
        from: base,
      },
    ],
    new Date(Date.now() - minutes * 60_000),
  );
  return sha;
};
