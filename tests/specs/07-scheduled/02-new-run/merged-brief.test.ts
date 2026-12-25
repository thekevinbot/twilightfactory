/**
 * A scheduled agent that sets `merged` gets a brief of each pull request merged since its last run, with the pull
 * request's body, the issue it closed, its flags and its diff, so the review agent reads what landed without `gh`
 * (#1925, #2604). The bodies come from the sync's copy of GitHub (#3396): tf reads no pull requests or issues itself.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { openPull, startTrain, trainStore } from '../../../utils/train.ts';
import { dated, trainCheckout } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
const YEAR = new Date().getUTCFullYear();
// The agent fires once a year, so its first run's window is the 25 hours before 1 January.
const OLD = new Date(`${YEAR - 1}-12-01T10:00:00Z`);
const NEW = new Date(`${YEAR - 1}-12-31T01:00:00Z`);
const LAST_DUE = `${YEAR - 1}-12-31T06:00:00.000Z`;
const LATER = new Date(`${YEAR - 1}-12-31T10:00:00Z`);

const flag = (level: number, comment: string) =>
  `target = "file"\ncommit = "abc"\nfile = "packages/a.ts"\nline = 1\ncolumn = 1\nlevel = ${level}\ncomment = "${comment}"\nsource = "issue #101"\ncreated = 2026-12-07T00:00:00Z\n`;

const merged = (
  number: number,
  title: string,
  body: string,
  fixes: number[] = [],
) => ({
  [`pull-requests/${number}.json`]: openPull(
    repo,
    number,
    `issue-${number}`,
    `h${number}`,
    {
      state: 'merged',
      title,
      body,
      fixes,
    },
  ),
});

const closed = (number: number, title: string, body: string) => ({
  [`issues/${number}.json`]: {
    number,
    title,
    body,
    state: 'closed',
    labels: [],
    author: 'thekevinscott',
    url: `https://github.com/${repo}/issues/${number}`,
    createdAt: `${YEAR - 1}-12-01T00:00:00Z`,
  },
});

// main's history, each merge dated where the brief's window needs it, pushed to origin.
const history = async ({ later = false } = {}) => {
  const checkout = await trainCheckout(repo, []);
  const { cwd } = checkout;
  let date = OLD;
  const git = (...args: string[]) => dated(cwd, date, ...args);
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  };
  const branch = (
    name: string,
    from: string,
    files: Record<string, string>,
  ) => {
    git('checkout', '-q', '-B', name, from);
    for (const [file, text] of Object.entries(files)) {
      write(file, text);
    }
    git('add', ...Object.keys(files));
    git('commit', '-q', '-m', `Work on ${name}`);
  };
  const merge = (into: string, from: string, message: string) => {
    git('checkout', '-q', into);
    git('merge', '-q', '--no-ff', '-m', message, from);
  };
  write('packages/a.ts', 'export const a = 1;\n');
  write('tests/specs/x.test.ts', "test('x', () => {});\n");
  write('docs/guide.md', '# Guide\n');
  write(
    'agents/review/agent.json',
    JSON.stringify({
      name: 'review',
      label: 'review',
      cron: '0 0 1 1 *',
      merged: true,
    }),
  );
  write('agents/review/system.md', 'Review what merged.\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  // Merged before the window: not in the brief.
  branch('issue-5', 'main', { 'packages/old.ts': 'export const old = 1;\n' });
  merge('main', 'issue-5', 'Merge pull request #5 from owner/issue-5');
  date = NEW;
  // A train with two pull requests, merged with the subjects tf's train writes (#2604).
  branch('issue-11', 'main', {
    'packages/a.ts': 'export const a = 2;\nexport const b = 3;\n',
    'tests/specs/x.test.ts': "test('x', () => { expect(1).toBe(1); });\n",
    '.tf/review/aa11/comment.toml': flag(3, 'Low flag on eleven.'),
    '.tf/review/bb11/comment.toml': flag(1, 'High flag on eleven.'),
    '.tf/review/cc11/comment.toml': 'level = 2\ncomment = "Cut off',
  });
  branch('issue-12', 'main', { 'docs/guide.md': '# Guide\n\nMore words.\n' });
  git('checkout', '-q', '-B', 'train', 'main');
  merge('train', 'issue-11', 'Train: pull request #11 from issue-11');
  merge('train', 'issue-12', 'Train: pull request #12 from issue-12');
  merge('main', 'train', 'Merge pull request #20 from owner/train');
  // Admin-merged, no train.
  branch('issue-13', 'main', {
    'packages/b.ts': 'export const b = 1;\n'.repeat(5),
  });
  merge('main', 'issue-13', 'Merge pull request #13 from owner/issue-13');
  // A fix train that lands one pull request (#2604).
  branch('issue-15', 'main', { 'packages/d.ts': 'export const d = 1;\n' });
  git('checkout', '-q', '-B', 'train-fix-30', 'main');
  merge('train-fix-30', 'issue-15', 'Fix train: pull request #15');
  merge(
    'main',
    'train-fix-30',
    'Merge pull request #31 from owner/train-fix-30',
  );
  if (later) {
    date = LATER;
    branch('issue-14', 'main', { 'packages/c.ts': 'export const c = 1;\n' });
    git('checkout', '-q', '-B', 'train', 'main');
    merge('train', 'issue-14', 'Train: pull request #14 from issue-14');
    merge('main', 'train', 'Merge pull request #21 from owner/train');
  }
  git('checkout', '-q', 'main');
  git('push', '-q', 'origin', 'HEAD:main');
  git('fetch', '-q', 'origin');
  return { ...checkout, git, main: git('rev-parse', 'HEAD').trim() };
};

type History = Awaited<ReturnType<typeof history>>;

const store = (checkout: History) => ({
  ...trainStore(checkout, []),
  ...merged(11, 'Rank the brief', 'Ranks it.\n\nFixes #101', [101]),
  ...merged(12, 'Reword the guide', 'Words.\n\nFixes #102', [102]),
  ...merged(13, 'Add b', 'Adds b.'),
  ...merged(14, 'Add c', 'Adds c.'),
  ...merged(15, 'Add d', 'Adds d.'),
  ...closed(101, 'Give the agent a brief', 'Issue one-oh-one body.'),
  ...closed(102, 'Fix the guide', 'Issue one-oh-two body.'),
});

const worktree = (cwd: string) => path.join(cwd, '.worktrees', 'agent-review');

// The review agent's brief once tf has written it, and the loop that wrote it.
const brief = async (checkout: History) => {
  const loop = await startTrain(checkout, store(checkout));
  const file = path.join(
    worktree(checkout.cwd),
    '.state',
    'merged',
    'brief.md',
  );
  // tf starts the agent once its brief is whole.
  await until(() => loop.starts().length > 0, 10_000);
  return {
    loop,
    dir: worktree(checkout.cwd),
    text: readFileSync(file, 'utf8'),
  };
};

// The same history plus #14, merged after the review agent's last run.
const ranBefore = async () => {
  const checkout = await history({ later: true });
  const dir = worktree(checkout.cwd);
  checkout.git(
    'worktree',
    'add',
    '-q',
    '--no-track',
    dir,
    '-b',
    'agent-review',
    'origin/main',
  );
  mkdirSync(path.join(dir, '.state/scheduled'), { recursive: true });
  writeFileSync(path.join(dir, '.state/.gitignore'), '*\n');
  writeFileSync(
    path.join(dir, '.state/scheduled/agent.json'),
    JSON.stringify({ state: 'complete', tries: 1, due: LAST_DUE }),
  );
  return checkout;
};

/** Pull requests #11 to #15 landed by train, fix train and admin merge in the day before the review agent's first run. */
describe('A new run of an agent that sets merged', () => {
  let first: Awaited<ReturnType<typeof brief>>;
  let next: Awaited<ReturnType<typeof brief>>;
  beforeAll(async () => {
    first = await brief(await history());
    next = await brief(await ranBefore());
  }, 60_000);

  /** The brief holds each pull request merged in the window and none from before it, with no GitHub reads. */
  test('It gets a brief of each pull request merged since its last run', async () => {
    const { loop, dir, text } = first;
    expect(text).toContain('Ranks it.');
    expect(text).toContain('### Issue #101: Give the agent a brief');
    expect(text).toContain('Issue one-oh-one body.');
    expect(text).toContain('tests/specs/x.test.ts');
    expect(text).toContain('packages/b.ts');
    expect(text).not.toContain('#5 ');
    expect(text).not.toContain('packages/old.ts');
    expect(
      readFileSync(path.join(dir, '.state/merged/11.diff'), 'utf8'),
    ).toContain('export const b = 3;');
    expect(existsSync(path.join(dir, '.state/merged/13.diff'))).toBe(true);
    const reads = (await loop.github.requests()).filter(
      ({ method, absoluteUrl }) =>
        method === 'GET' && /\/(?:pulls|issues)\b/.test(absoluteUrl),
    );
    expect(reads).toEqual([]);
  });

  /**
   * A train's merges onto `train` end with the branch, and a fix train's start with "Fix train", so the brief reads both
   * to list each pull request a train landed by number (#2604).
   */
  test('The brief lists each pull request a train or a fix train landed', async () => {
    const { text } = first;
    expect(text).toContain('## #11 Rank the brief');
    expect(text).toContain('## #12 Reword the guide');
    expect(text).toContain('## #15 Add d');
  });

  /**
   * A pull request's flags read most important first, so the level 0 ones aren't missed. One an agent wrote as broken
   * TOML is left out, and costs the brief none of the others.
   */
  test("The brief lists a pull request's flags highest level first", async () => {
    const { text } = first;
    expect(text).toContain('High flag on eleven.');
    expect(text.indexOf('High flag on eleven.')).toBeLessThan(
      text.indexOf('Low flag on eleven.'),
    );
    expect(text).not.toContain('Cut off');
  });

  /** A pull request that skipped the train is marked, since no batch tested it, and docs-only changes sink to the bottom. */
  test('The brief marks a pull request that landed without a train, and ranks docs-only changes last', async () => {
    const { text } = first;
    const section = (number: number) =>
      text.split(/^## /m).find(part => part.startsWith(`#${number} `)) ?? '';
    expect(section(13)).toContain('without a train');
    expect(section(11)).not.toContain('without a train');
    expect(text.indexOf('## #13')).toBeLessThan(text.indexOf('## #12'));
    expect(text.indexOf('## #11')).toBeLessThan(text.indexOf('## #12'));
  });

  /** The window starts where the last run was due, so no merge falls between two runs. */
  test("The next run's brief starts where the last run's fire was due", async () => {
    const { text } = next;
    expect(text).toContain('## #14');
    expect(text).not.toContain('## #11');
    expect(text).not.toContain('## #13');
  });
});
