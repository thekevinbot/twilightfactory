import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HALF = '.git/worktrees/half-made';

// The files git has written when it is partway through making a worktree.
const MAKE = `mkdir -p ${HALF}
  echo /tmp/half-made/.git > ${HALF}/gitdir
  : > ${HALF}/HEAD
  : > ${HALF}/commondir`;

const ONCE = 'mkdir .git/slowed 2>/dev/null';

// Another process is making a worktree meanwhile.
const ELSEWHERE = `${ONCE} && { ${MAKE}
  (sleep 0.1; rm -r ${HALF}) > /dev/null 2>&1 & } ;;`;

const CASES = {
  // tf's own first worktree takes a tenth of a second to make.
  add: `*'worktree add'*)
  ${ONCE} && { ${MAKE}
  sleep 0.1
  rm -r ${HALF}; } ;;`,
  'add beside another': `*'worktree add'*)
  ${ELSEWHERE}`,
  'list beside another': `*'worktree list'*)
  ${ELSEWHERE}`,
};

/** A PATH whose git leaves a worktree half made for a tenth of a second, the first time tf runs the case's command. */
export const slowGit = (when: keyof typeof CASES) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-slow-git-'));
  const file = path.join(dir, 'git');
  const PATH = process.env.PATH ?? '';
  writeFileSync(
    file,
    `#!/bin/sh
PATH='${PATH}'
case "$*" in
${CASES[when]}
esac
exec git "$@"
`,
  );
  chmodSync(file, 0o755);
  return `${dir}:${PATH}`;
};
