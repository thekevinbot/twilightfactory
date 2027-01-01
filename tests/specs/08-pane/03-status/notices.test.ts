/**
 * What tf says in the chat as it pulls main and tidies up. The chat gets tf's own fixed words. What git or a build
 * printed goes to the ERROR rows at the pane's bottom, so raw output never reaches the chat (#849).
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Terminal } from 'curtaincall-cli';
import { describe, expect, test } from 'vitest';
import { modWithCli } from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  repo,
  sharedClaude,
  shown,
} from '../../../utils/claude.ts';
import { git, pushCommit, trainCheckout } from '../../../utils/train-git.ts';
import {
  closedPull,
  mergedWorktree,
  trackMain,
} from '../../../utils/worktrees.ts';

const START_MS = 30_000;

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;
type Checkout = Awaited<ReturnType<typeof trainCheckout>>;

const rowOf = ({ term }: Claude, text: string) =>
  term.getByText(text).cells[0]?.row ?? Number.NaN;

const linesWith = ({ term }: Claude, text: string) =>
  term
    .getBuffer()
    .map(row => row.join(''))
    .filter(line => line.includes(text));

// A checkout with an origin on disk that main tracks, once `change` has set it up. `change` gives main's head.
const world = (change: (checkout: Checkout) => string) => async () => {
  const checkout = await trainCheckout(repo, []);
  trackMain(checkout);
  return { cwd: checkout.cwd, sha: change(checkout) };
};

// A merged pull request makes tf pull main again.
const merge = async ({ cwd, sha, seed }: Claude) =>
  seed(closedPull({ repo, cwd, main: sha } as Checkout, 44, 'merged'));

/** Main moved on origin, and the build tf runs after pulling it has a type error. */
describe('A failed rebuild', () => {
  const error = "a.ts(3,1): error TS2304: Cannot find name 'x'.";
  const claude = claudePerTest({
    world: world(({ cwd, main }) => {
      appendFileSync(
        path.join(cwd, '.twilightfactory.toml'),
        `after_pull = """echo "${error}"; exit 2"""\n`,
      );
      return pushCommit(cwd, main, 'refs/heads/main', 'new.txt');
    }),
    started: term => shown(term.getByText('error TS2304'), START_MS),
  });

  /** The error is there to act on, in the one place raw output belongs (#849). */
  test('is a fixed line in the chat, with the error under ERROR', async () => {
    const { term } = claude();
    await shown(term.getByText('tf: rebuild after pull failed'));
    expect(linesWith(claude(), 'error TS2304')).toHaveLength(1);
    expect(rowOf(claude(), 'error TS2304')).toBeGreaterThan(
      rowOf(claude(), 'ERROR'),
    );
    expect(term.getByText('after_pull failed').cells).toEqual([]);
  });
});

/** tf pulls main and fails to rebuild fifty times in a row, all in one go. */
describe('Many failed rebuilds at once', () => {
  const FAILED = 50;
  const claude = claudePerTest({
    plugin: modWithCli(
      `if (process.argv[2] === 'run') {
  for (let at = 1; at <= ${FAILED}; at += 1) {
    console.log('notice: pulled main to abc123' + at);
    console.log('notice: after_pull failed: error ' + at + ' of ${FAILED}');
  }
}`,
    ),
    started: term =>
      shown(term.getByText(`tf: pulled main to abc123${FAILED}`), START_MS),
  });

  /**
   * A pull clears the last error and a failure sets one, and Claude Code may write the two in either order. So a rebuild
   * that failed right after its pull was sometimes in the chat with no error on the pane, and nothing brought it back
   * (#3396).
   */
  test('leave the newest error in the pane', async () => {
    await shown(claude().term.getByText(`error ${FAILED} of ${FAILED}`));
  });
});

const LABEL = "couldn't pull main";
// Main tracks a remote that isn't there, as when GitHub can't be reached.
const unreachable = {
  world: world(({ cwd, main }) => {
    git(cwd, 'remote', 'add', 'gone', '/tmp/GIT_SAYS_THIS');
    git(cwd, 'config', 'branch.main.remote', 'gone');
    return main;
  }),
  started: (term: Terminal) => shown(term.getByText(LABEL), START_MS),
};

/** tf starts on a main whose remote isn't there. */
describe('A main tf cannot pull', () => {
  const claude = sharedClaude(unreachable);

  /** Git's words can name a private repository or a path, so not even the pane shows them (#1826). */
  test("is a fixed label under ERROR, with none of git's words", async () => {
    const { term } = claude();
    await shown(term.getByText('tf: did not pull main'));
    expect(rowOf(claude(), LABEL)).toBeGreaterThan(rowOf(claude(), 'ERROR'));
    expect(term.getByText('GIT_SAYS_THIS').cells).toEqual([]);
  });

  /** Claude Code puts the mod's name before each line, and tf once put it there too: "tf: tf: did not pull main" (#3396). */
  test("has tf's name before it once in the chat", async () => {
    const { term } = claude();
    await shown(term.getByText('tf: did not pull main'));
    expect(linesWith(claude(), 'tf: tf:')).toEqual([]);
  });
});

/** The remote is back after a pull failed. */
describe('A failed pull', () => {
  const claude = claudePerTest(unreachable);

  /** A pull that finds nothing new is still a good one, so an old failure doesn't linger (#1826). */
  test('leaves the pane once a pull works, even with nothing new', async () => {
    const { term, cwd } = claude();
    git(cwd, 'config', 'branch.main.remote', 'origin');
    await merge(claude());
    await expect
      .poll(() => term.getByText(LABEL).cells, { interval: 10 })
      .toEqual([]);
    expect(term.getByText('ERROR').cells).toEqual([]);
  });
});

/** Two merged worktrees tf can't remove: git refuses one, which is locked, and tf itself keeps one with an unsaved edit. */
describe('A merged worktree tf keeps', () => {
  const claude = claudePerTest({
    // Any worktree counts as idle.
    env: { TF_HUNG_MS: '1' },
    world: world(checkout => {
      const { cwd, origin } = checkout;
      git(cwd, 'worktree', 'lock', mergedWorktree(checkout, 'locked'));
      const edited = mergedWorktree(checkout, 'edited');
      writeFileSync(path.join(edited, 'unsaved.txt'), '');
      return git(origin, 'rev-parse', 'main');
    }),
    started: term =>
      shown(term.getByText('fatal: cannot remove a locked'), START_MS),
  });

  /** tf's own reason is safe in the chat whole. Of git's, the chat says only that git failed (#852). */
  test("is in the chat with tf's reason, and git's own words are under ERROR", async () => {
    const { term } = claude();
    const kept = (name: string, why: string) =>
      `tf: ${name} merged into main: kept .worktrees/${name}: ${why}`;
    await shown(term.getByText(kept('edited', 'uncommitted changes')));
    await shown(term.getByText(kept('locked', 'git failed')));
    expect(linesWith(claude(), 'cannot remove')).toHaveLength(1);
    expect(rowOf(claude(), 'cannot remove')).toBeGreaterThan(
      rowOf(claude(), 'ERROR'),
    );
  });
});

/** The checkout's main tracks no branch, so tf leaves it alone. */
describe('A main that tracks nothing', () => {
  const NOTICE =
    'tf: did not pull main: There is no tracking information for main';
  const claude = claudePerTest({
    started: term => shown(term.getByText(NOTICE), START_MS),
  });

  /** These are tf's own words for a choice it made, so the chat has them whole and nothing is an error (#849). */
  test('is said whole in the chat, and is no error', async () => {
    await shown(claude().term.getByText(/passing/));
    expect(claude().term.getByText(NOTICE).isVisible()).toBe(true);
    expect(claude().term.getByText('ERROR').cells).toEqual([]);
  });
});

/** tf said it kept a worktree, then started again on new code and said so again, before it pulled main. */
describe('A notice tf repeats after a restart', () => {
  const NOTICE =
    'issue-719 merged into main: kept .worktrees/issue-719: unpushed commits';
  const claude = claudePerTest({
    world: world(({ cwd, main }) =>
      pushCommit(cwd, main, 'refs/heads/main', 'new.txt'),
    ),
    plugin: modWithCli(
      `const { existsSync, writeFileSync } = await import('node:fs');
if (process.argv[2] === 'run') {
  console.log('notice: ${NOTICE}');
  const ran = new URL('ran-' + process.cwd().replaceAll('/', '-'), import.meta.url);
  if (!existsSync(ran)) {
    writeFileSync(ran, '');
    console.log('tf: exiting: its code changed');
    process.exit(0);
  }
}`,
    ),
    started: term => shown(term.getByText('tf: pulled main to'), START_MS),
  });

  /** tf restarts after each merge, and said the same of each kept worktree every time (#2237). */
  test('is in the chat once', () => {
    expect(linesWith(claude(), 'kept .worktrees/issue-719')).toHaveLength(1);
  });
});

/** tf's loop prints main's state and a notice about #91 before one about main. */
describe('What tf says about one issue', () => {
  const claude = claudePerTest({
    plugin: modWithCli(
      `if (process.argv[2] === 'run') {
  console.log('main: STOP');
  console.log('notice: #91 has conflicts: started the conflict resolver');
  console.log('notice: pulled main to abc1234');
}`,
    ),
    started: term =>
      shown(term.getByText('tf: pulled main to abc1234'), START_MS),
  });

  /** It belongs to the issue's row. The chat has only what concerns the whole repository, and none of tf's raw lines. */
  test('stays out of the chat', () => {
    const { term } = claude();
    expect(term.getByText('has conflicts').cells).toEqual([]);
    expect(term.getByText('main: STOP').cells).toEqual([]);
  });
});
