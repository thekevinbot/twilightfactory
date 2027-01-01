/**
 * Where the agent the pane's `a` key or a claim starts runs: in a worktree an earlier start left behind (#941), marking
 * working a state file an earlier agent left complete (#1169), and named for its issue in Claude Code's agent list
 * (#1719). Seen through Claude Code with tf's mod, with issue #91 in the sync's store (#3396) and a model WireMock
 * answers.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  claudePerTest,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude.ts';
import { modWithCli } from '../../../utils/agent-world.ts';
import { admin } from '../../../utils/github.ts';
import { takeKeys } from '../../../utils/pane.ts';
import { checkout } from '../../../utils/repo.ts';
import { git } from '../../../utils/train-git.ts';
import { timeLeft } from '../../../utils/until.ts';

const stateFile = (cwd: string) =>
  path.join(cwd, '.worktrees/issue-91/.state/agent/agent.json');

// A checkout with #91's worktree in it; `state` is what an earlier agent left there, if any.
const world = async (state?: object) => {
  const made = await checkout(repo);
  git(
    made.cwd,
    'worktree',
    'add',
    '-q',
    path.join(made.cwd, '.worktrees/issue-91'),
    '-b',
    'issue-91',
  );
  if (state) {
    mkdirSync(path.dirname(stateFile(made.cwd)), { recursive: true });
    writeFileSync(stateFile(made.cwd), JSON.stringify(state));
  }
  return made;
};

// Claude Code with open issue #91 in its pane.
const withIssue = (options: Parameters<typeof claudePerTest>[0]) => {
  const claude = claudePerTest(options);
  beforeEach(async () => {
    const { seed, term } = claude();
    await seed(openIssue(91, 'Open and in review'));
    await shown(term.getByText(/#91 /), 30_000);
  }, 60_000);
  return claude;
};

// The same with the ring on #91's row, where `a` starts its agent.
const onIssue = (options: Parameters<typeof claudePerTest>[0]) => {
  const claude = withIssue(options);
  beforeEach(async () => {
    const { term } = claude();
    await takeKeys(term, /#91 /);
    await shown(term.getByText('a start an agent'), 30_000);
  }, 60_000);
  return claude;
};

// The model is asked, by a tf-worker with tf's brief, to work on #91.
const briefed = (token: string) =>
  vi.waitFor(
    async () => {
      const { count } = await admin('requests/count', {
        method: 'POST',
        body: JSON.stringify({
          method: 'POST',
          urlPath: '/v1/messages',
          headers: { Authorization: { contains: token } },
          bodyPatterns: [
            { contains: 'Work on issue #91' },
            { contains: "You are one of twilight factory's (tf's) agents." },
          ],
        }),
      });
      if (count === 0) {
        throw new Error('no tf-worker prompt yet');
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );

/** `a` on #91's row, where an earlier start left its worktree and branch. */
describe('The a key on an issue whose worktree exists', () => {
  const claude = onIssue({
    modelDelayMs: 0,
    world: () => world(),
  });

  /**
   * An earlier start left .worktrees/issue-91 and branch issue-91 with no agent in it; the new agent starts there
   * instead of failing (#941). It starts as a tf-worker with tf's brief, which `a` once left out (#1187), even in a
   * repository like this one with no agent types of its own (#1330).
   */
  test("starts the agent there, with tf-worker's brief", async () => {
    const { github, term } = claude();
    term.write('a');
    await briefed(github.token);
    expect(term.getByText(/tf: no agent on #91/).cells).toEqual([]);
  });
});

// A checkout with branch issue-91 and no worktree for it.
const branchOnly = async () => {
  const made = await checkout(repo);
  git(made.cwd, 'branch', 'issue-91');
  return made;
};

/** `a` on #91's row, where the issue's branch is left and its worktree is gone. */
describe('The a key on an issue with only a branch', () => {
  const claude = onIssue({ modelDelayMs: 0, world: branchOnly });

  /** git makes no branch that exists, so every press failed with a toast and the issue got no agent (#3396). */
  test('starts the agent in a new worktree on that branch', async () => {
    const { cwd, github, term } = claude();
    term.write('a');
    await briefed(github.token);
    expect(term.getByText(/tf: no agent on #91/).cells).toEqual([]);
    expect(
      git(path.join(cwd, '.worktrees/issue-91'), 'branch', '--show-current'),
    ).toBe('issue-91');
  });
});

/** `a` on #91's row, where an earlier agent ended with no commits and left its state file complete. */
describe('The a key on an issue whose earlier agent ended', () => {
  const claude = onIssue({
    modelDelayMs: 60_000,
    world: () => world({ state: 'complete', tries: 1, pid: 1 }),
  });

  /** The new agent marks the state file working, or tf takes its first commit for a finished delivery (#1169). */
  test('marks the state file working', async () => {
    const { cwd, term } = claude();
    term.write('a');
    await vi.waitFor(
      () => {
        if (!readFileSync(stateFile(cwd), 'utf8').includes('"working"')) {
          throw new Error('state file not working yet');
        }
      },
      { timeout: timeLeft(), interval: 10 },
    );
  });
});

/** Claimed #91's agent, whose model never answers while the spec looks, so it stays in the list. */
describe("Claude Code's agent list", () => {
  const claude = withIssue({ modelDelayMs: 60_000 });

  /**
   * The list showed every tf agent by its type, `tf:tf-worker`, so nothing said which issue it was on (#1719, #2046). The
   * time it has run and its tokens stay at the right edge, as on every other agent's row.
   */
  test('names the agent issue #91, not tf:tf-worker, with its time and tokens at the right edge', async () => {
    const { seed, term } = claude();
    await seed(openIssue(91, 'Open and in review', { labels: ['claim'] }));
    await shown(term.getByText(/issue #91 {20,}\d+s · ↓ \d+ tokens/));
    expect(term.getByText('tf-worker').cells).toEqual([]);
  });
});

// A copy of tf's mod with no tf-worker brief to register; the loop's CLI is the real one beside it.
const modWithoutBrief = () => {
  const mod = fileURLToPath(
    new URL('../../../../packages/twilight-factory/mod', import.meta.url),
  );
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-mod-no-brief-'));
  cpSync(mod, path.join(dir, 'mod'), { recursive: true });
  rmSync(path.join(dir, 'mod/worker/tf-worker.md'));
  symlinkSync(path.join(mod, '../dist'), path.join(dir, 'dist'));
  return path.join(dir, 'mod');
};

/** `a` when the mod can't register its tf-worker agent type. */
describe('The a key with no tf-worker type', () => {
  const claude = onIssue({
    modelDelayMs: 0,
    plugin: modWithoutBrief(),
    world: () => world(),
  });

  /** A failed registration says so on the pane with a fixed reason, rather than starting no agent silently (#1485). */
  test("says it couldn't register tf-worker", async () => {
    const { term } = claude();
    term.write('a');
    await shown(
      term.getByText("tf: no agent on #91: couldn't register tf-worker"),
    );
  });
});

/** tf's loop ends once the spec says so, and dies on every start after that, as on a broken build. */
describe('The a key while tf is down', () => {
  const plugin = modWithCli(
    `const { existsSync } = await import('node:fs');
const broken = new URL('broken', import.meta.url);
if (process.argv[2] === 'run') {
  if (existsSync(broken)) { throw new Error('boom'); }
  setInterval(() => existsSync(broken) && process.exit(1), 20);
}`,
  );
  const claude = onIssue({ modelDelayMs: 0, world: () => world(), plugin });
  beforeEach(async () => {
    writeFileSync(path.join(plugin, '../dist/broken'), '');
    await shown(claude().term.getByText('tf crashed'), 30_000);
  }, 60_000);

  /** tf makes the worktree and the task, so there is no agent without it. The key must say so, not do nothing (#3396). */
  test('says that tf crashed, and starts no agent', async () => {
    const { github, term } = claude();
    term.write('a');
    await shown(term.getByText('tf: no agent on #91: crashed'));
    expect(
      (await github.requests()).filter(({ absoluteUrl }) =>
        absoluteUrl.includes('/v1/messages'),
      ),
    ).toEqual([]);
  });
});
