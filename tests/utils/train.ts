import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const git = (cwd: string, ...args: string[]) => dated(cwd, undefined, ...args);

// `git` with its commits dated `at`, when given.
const dated = (cwd: string, at: Date | undefined, ...args: string[]) =>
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
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', cwd);
  git(cwd, 'remote', 'add', 'origin', origin);
  await writeFile(path.join(cwd, '.twilightfactory.toml'), 'merge = "train"\n');
  git(cwd, 'add', '.twilightfactory.toml');
  git(cwd, 'commit', '-q', '-m', 'trains');
  git(cwd, 'push', '-q', 'origin', 'HEAD:main');
  git(cwd, 'fetch', '-q', 'origin');
  const main = git(cwd, 'rev-parse', 'HEAD');
  const heads = new Map<number, string>();
  for (const pull of pulls) {
    const file = clash.includes(pull) ? 'clash.txt' : `pr-${pull}.txt`;
    git(cwd, 'checkout', '-q', '--detach', main);
    await writeFile(path.join(cwd, file), `${pull}\n`);
    git(cwd, 'add', file);
    dated(cwd, committed, 'commit', '-q', '-m', `pull request ${pull}`);
    git(cwd, 'push', '-q', 'origin', `HEAD:refs/pull/${pull}/head`);
    heads.set(pull, git(cwd, 'rev-parse', 'HEAD'));
  }
  git(cwd, 'checkout', '-q', 'main');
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
  return { cwd, origin, main, heads, branch, otherTrains };
};

// One open pull request as the sync writes pull-requests/<n>.json.
export const openPull = (
  repo: string,
  number: number,
  head: string,
  headSha: string,
  fields: Record<string, unknown> = {},
) => ({
  number,
  nodeId: `PR_${number}`,
  title: `Pull request ${number}`,
  body: '',
  url: `https://github.com/${repo}/pull/${number}`,
  author: 'thekevinbot',
  head,
  base: 'main',
  headSha,
  state: 'open',
  draft: false,
  mergeable: 'mergeable',
  createdAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:00:00Z',
  autoMerge: false,
  labels: [],
  closes: [],
  ...fields,
});

// Main's rulesets as the sync copies them, already requiring the train's check, so tf has none to write.
export const trainRules = {
  'rulesets.json': [
    {
      id: 1,
      name: 'main',
      target: 'branch',
      source_type: 'Repository',
      enforcement: 'active',
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [
        {
          type: 'pull_request',
          parameters: { allowed_merge_methods: ['merge'] },
        },
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: false,
            required_status_checks: [{ context: 'Train tests' }],
          },
        },
      ],
    },
  ],
};

// Long ago, so tf's own rebuild on the same main never shares a train's sha.
const PAST = new Date('2026-01-01T00:00:00Z');

// A train already built and pushed to `name` on origin, as tf builds one: `base` with each head merged in, --no-ff.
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
      `Train: pull request #${pull} from issue-${pull}`,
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

// One train-tests.yml run on `branch` at `sha`, as the sync writes runs/<id>.json.
export const trainRun = (
  repo: string,
  id: number,
  branch: string,
  sha: string,
  fields: Record<string, unknown> = {},
) => ({
  id,
  workflow: 'train-tests.yml',
  name: 'Train tests',
  title: 'Train tests',
  event: 'pull_request',
  branch,
  sha,
  status: 'completed',
  conclusion: 'success',
  attempt: 1,
  pullRequests: [],
  createdAt: '2026-12-14T00:00:00Z',
  startedAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:05:00Z',
  url: `https://github.com/${repo}/actions/runs/${id}`,
  ...fields,
});

// Resolves once the loop has printed `count` train ticks, or after `ms`.
export const trainTicks = async (
  output: () => string,
  count: number,
  ms: number,
) => {
  const deadline = Date.now() + ms;
  while (
    (output().match(/^tick: train \d+$/gm) ?? []).length < count &&
    Date.now() < deadline
  ) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
  return (output().match(/^tick: train \d+$/gm) ?? []).length;
};
