import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Each checkout's origin, and every file in each commit made here, so merging two of them needs no git.
const origins = new Map<string, string>();
export const madeFrom = (cwd: string, origin: string) => {
  origins.set(cwd, origin);
};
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
export const importCommits = (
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

export const treeOf = (sha: string) => {
  const tree = trees.get(sha);
  if (!tree) {
    throw new Error(`${sha} was not made by these helpers`);
  }
  return tree;
};

// Origin of the checkout `cwd`, whose copy of origin's `ref` moves to `sha`, as a push or a fetch moves it.
export const originOf = (cwd: string) => origins.get(cwd) ?? '';
export const track = (cwd: string, ref: string, sha: string) => {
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
