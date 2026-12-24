import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { git } from './train-git.ts';

export const SPEC = 'tests/specs/foo/bar.test.ts';

const write = (dir: string, file: string, text = 'x\n') => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};

const commit = (dir: string, file: string) => {
  write(dir, file);
  git(dir, 'add', file);
  git(dir, 'commit', '-q', '-m', `Add ${file}`);
};

// A clone on issue-12, whose origin has main.
const clone = (dir: string) => {
  const origin = `${dir}.git`;
  git(path.dirname(dir), 'init', '-q', '--bare', '-b', 'main', origin);
  git(path.dirname(dir), 'clone', '-q', origin, dir);
  commit(dir, 'README.md');
  git(dir, 'push', '-q', 'origin', 'HEAD:main');
  git(dir, 'checkout', '-q', '-b', 'issue-12');
};

const pushed = (dir: string) => {
  clone(dir);
  commit(dir, 'pushed.ts');
  git(dir, 'push', '-q', 'origin', 'issue-12');
};

const unpushed = (dir: string) => {
  clone(dir);
  commit(dir, 'local.ts');
};

// The states an agent's branch can be in when it runs git.
const STATES = {
  // Its one commit is on origin.
  pushed,
  // As `pushed`, with one more that isn't.
  ahead: (dir: string) => {
    pushed(dir);
    commit(dir, 'local.ts');
  },
  // Its one commit is not on origin.
  unpushed,
  // Made from another branch's pushed commit, with nothing of its own on origin.
  neverPushed: (dir: string) => {
    pushed(dir);
    git(dir, 'checkout', '-q', '-b', 'issue-13');
  },
  // A new spec is staged, beside two messages in files.
  specStaged: (dir: string) => {
    unpushed(dir);
    write(dir, SPEC);
    git(dir, 'add', SPEC);
    write(dir, 'plain.txt', 'Add the spec\n\nIt checks bar.\n');
    write(dir, 'red.txt', 'Add the spec\n\nRed: expected 1 to be 2\n');
  },
  // A new spec no `git add` has seen.
  specNew: (dir: string) => {
    unpushed(dir);
    write(dir, SPEC);
  },
  specChanged: (dir: string) => {
    unpushed(dir);
    commit(dir, SPEC);
    write(dir, SPEC, 'y\n');
  },
  sourceStaged: (dir: string) => {
    unpushed(dir);
    write(dir, 'src/bar.ts');
    write(dir, 'tests/helpers/x.ts');
    git(dir, 'add', '-A');
  },
  // A merge of main, which brought in a spec, with its conflict resolved and not yet committed.
  merging: (dir: string) => {
    clone(dir);
    git(dir, 'checkout', '-q', 'main');
    write(dir, SPEC);
    write(dir, 'README.md', 'main\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'main');
    git(dir, 'checkout', '-q', 'issue-12');
    write(dir, 'README.md', 'issue\n');
    git(dir, 'commit', '-qam', 'issue');
    try {
      git(dir, 'merge', '-q', 'main');
    } catch {
      write(dir, 'README.md', 'both\n');
      git(dir, 'add', 'README.md');
    }
  },
};

type State = keyof typeof STATES;

// Git commands for an agent to run, each on its own copy of a repository, as those that are let through change it.
export const commitCases = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tf-commits-'));
  const copies: [State, string][] = [];
  return {
    // `commands`, with each git in them that acts on the branch pointed at a copy in `state`.
    on: (state: State, commands: string[]) =>
      commands.map(command => {
        const dir = path.join(root, `${copies.length}`);
        copies.push([state, dir]);
        return command.replaceAll(
          /\bgit (?=add|commit|fetch|rebase|reset)/g,
          `git -C ${dir} `,
        );
      }),
    make: () => {
      for (const [state, make] of Object.entries(STATES)) {
        make(path.join(root, state));
      }
      for (const [state, dir] of copies) {
        cpSync(path.join(root, state), dir, { recursive: true });
      }
    },
  };
};
