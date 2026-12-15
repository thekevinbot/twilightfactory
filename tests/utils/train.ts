import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const git = (cwd: string, ...args: string[]) =>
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
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();

// A checkout of `repo` under merge = "train", pushing to a bare origin on disk, with one commit per pull request in
// `pulls` on refs/pull/<n>/head. Pull requests in `clash` all edit one file, so any two of them conflict.
export const trainCheckout = async (
  repo: string,
  pulls: number[],
  { clash = [] }: { clash?: number[] } = {},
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
    git(cwd, 'commit', '-q', '-m', `pull request ${pull}`);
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
  return { cwd, origin, main, heads, branch };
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
