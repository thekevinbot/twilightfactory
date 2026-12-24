import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commit } from './delivery.ts';
import { landFlags } from './review-tab.ts';
import { git } from './train-git.ts';

const LINES = Array.from({ length: 60 }, (_, at) => `line ${at + 1}`);
const LONG = `line 30 ${'is long '.repeat(60)}`;
const big = (changed: Record<number, string>) =>
  `${LINES.map((line, at) => changed[at + 1] ?? line).join('\n')}\n`;

const merge = (cwd: string, branch: string, ...message: string[]) => {
  git(
    cwd,
    'merge',
    '-q',
    '--no-ff',
    ...message.flatMap(each => ['-m', each]),
    branch,
  );
};

// Pull requests merged one by one and by train, a commit straight to main, and a flag on each.
export const landHistory = (cwd: string) => {
  commit(cwd, 'src/big.ts', big({}), 'Add the big file');
  git(cwd, 'checkout', '-q', '-b', 'issue-80');
  // Three files in one commit, and a fourth in the next.
  for (const [file, text] of [
    ['src/big.ts', big({ 5: 'line five', 30: LONG, 31: 'line thirty-one' })],
    ['.github/ci.yml', 'on: push\n'],
  ] as const) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
    git(cwd, 'add', file);
  }
  const changed = commit(
    cwd,
    'docs/notes.md',
    '# Notes\n\nRead **these**.\n',
    'Change the big file',
  );
  commit(cwd, 'src/other.ts', 'other\n', 'Add another file');
  git(cwd, 'checkout', '-q', 'main');
  merge(
    cwd,
    'issue-80',
    'Merge pull request #80 from acme/issue-80',
    'Change two lines',
  );
  const fork = git(cwd, 'rev-parse', 'main');
  const riders = [81, 82].map(number => {
    git(cwd, 'checkout', '-q', '-b', `issue-${number}`, fork);
    const file = `src/rider-${number}.ts`;
    return commit(cwd, file, `${number}\n`, `Rider ${number}`);
  });
  git(cwd, 'checkout', '-q', '-b', 'train', fork);
  for (const number of [81, 82]) {
    merge(
      cwd,
      `issue-${number}`,
      `Train: pull request #${number} from issue-${number}`,
    );
  }
  git(cwd, 'checkout', '-q', 'main');
  merge(cwd, 'train', 'Merge pull request #83 from acme/train', 'Train of two');
  const alone = commit(cwd, 'src/alone.ts', 'alone\n', 'Straight to main');
  landFlags(cwd, {
    line: {
      target: 'file',
      commit: changed,
      file: 'src/big.ts',
      line: 30,
      level: 1,
      comment: 'This line is a guess.',
      source: 'issue #80',
    },
    still: {
      target: 'file',
      commit: changed,
      file: 'src/big.ts',
      line: 50,
      level: 1,
      comment: 'It was here before.',
    },
    whole: { commit: changed, level: 2, comment: 'All of it.' },
    rider: { commit: riders[0] ?? '', level: 3, comment: 'By train.' },
    alone: { commit: alone, level: 4, comment: 'On its own.' },
  });
};
