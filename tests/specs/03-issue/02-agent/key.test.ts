/**
 * The pane's `a` key starts an agent on an issue (#569). It claims the issue, so tf delivers the agent's work (#1131),
 * and the agent gets a worktree of its own, never the main checkout. An issue whose agent finished starts again on one
 * press (#1461, #1463). Seen through Claude Code with tf's mod, with the issues in the sync's store (#3396).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  issue91,
  stateFileOf,
  storedWorld,
  worktreeOf,
} from '../../../utils/agent-world.ts';
import { claudePerTest, repo, shown } from '../../../utils/claude.ts';
import { openPull } from '../../../utils/train.ts';
import { timeLeft } from '../../../utils/until.ts';

type Pool = ReturnType<typeof claudePerTest>;

const HOOK_MS = 60_000;

// Puts the pane's cursor on issue #91's row, with its keys shown.
const onRow = async ({ term }: ReturnType<Pool>) => {
  await shown(term.getByText(/#91 /), HOOK_MS / 4);
  term.write('\x18');
  term.write('\t');
  await shown(term.getByText('a start an agent'), HOOK_MS / 4);
};

const writes = async ({ github }: ReturnType<Pool>, pattern: RegExp) =>
  (await github.writes()).filter(write => pattern.test(write));

const claimed = (claude: ReturnType<Pool>) =>
  vi.waitFor(
    async () => {
      const claims = await writes(claude, /^POST .*\/issues\/91\/labels$/);
      if (claims.length !== 1) {
        throw new Error(`claimed ${claims.length} times`);
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );

/** `a` on issue #91, from its row in the list or from its view. */
describe('Starting an agent from the pane', () => {
  const claude = claudePerTest({ world: storedWorld(issue91()) });

  beforeEach(() => onRow(claude()), HOOK_MS);

  /** a works from the list without opening the issue: it claims #91, and the agent's worktree is its own (#569, #1131). */
  test('a on an issue row claims it and starts its agent in a worktree of its own', async () => {
    const { cwd, term } = claude();
    term.write('a');
    await claimed(claude());
    expect(existsSync(worktreeOf(cwd, 91))).toBe(true);
    expect(term.getByText('start agent').cells).toEqual([]);
  });

  /** In the issue's own view, its start agent button claims #91 and starts its agent in a worktree of its own (#543). */
  test('a in the open issue view starts its agent from the start agent button', async () => {
    const { cwd, term } = claude();
    term.write('\r');
    await shown(term.getByText('start agent'));
    term.write('a');
    await claimed(claude());
    expect(existsSync(worktreeOf(cwd, 91))).toBe(true);
  });
});

const finishedWorld = async () => {
  const world = await storedWorld(issue91())();
  const file = stateFileOf(world.cwd, 91);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ state: 'complete', tries: 1 }));
  return world;
};

/** An open issue always gets an agent, so a finished one has no "done" to guard (#1250, #1463). */
describe('Starting an agent on an issue whose agent finished', () => {
  const claude = claudePerTest({ world: finishedWorld });

  beforeEach(() => onRow(claude()), HOOK_MS);

  /** One press claims it, and no comment goes up (#1250, #1463). */
  test('a on an issue whose agent finished claims it on one press and posts no comment', async () => {
    claude().term.write('a');
    await claimed(claude());
    expect(await writes(claude(), /\/comments$/)).toEqual([]);
  });
});

/** Pull request #92 closes #91, so tf's agents for it work on that pull request and a new one would only duplicate it. */
describe('An issue an open pull request closes', () => {
  const claude = claudePerTest({
    world: storedWorld({
      ...issue91(),
      'pull-requests/92.json': openPull(repo, 92, 'fix-92', 'a'.repeat(40), {
        fixes: [91],
      }),
    }),
  });

  beforeEach(async () => {
    const { term } = claude();
    await shown(term.getByText(/#91 /), HOOK_MS / 4);
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('x close'), HOOK_MS / 4);
  }, HOOK_MS);

  /** The row's keys and the issue's view offer no start, and a says why (#938). */
  test('a on its row starts nothing and says why, and its view has no start agent button', async () => {
    const { cwd, term } = claude();
    expect(term.getByText('a start an agent').cells).toEqual([]);
    term.write('a');
    await shown(term.getByText('tf: no agent: a pull request closes #91'));
    term.write('\r');
    await shown(term.getByText('The widget breaks on empty input.'));
    expect(term.getByText('start agent').cells).toEqual([]);
    expect(existsSync(worktreeOf(cwd, 91))).toBe(false);
    expect(await writes(claude(), /\/issues\/91\/labels$/)).toEqual([]);
  });
});
