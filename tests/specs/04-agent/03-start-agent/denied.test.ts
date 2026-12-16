/**
 * What tf shows when Claude Code refuses the agent it starts: a PreToolUse hook here denies the Agent tool. The pane
 * names the kind of refusal with a fixed label, never the hook's own text (#1285, #835, #1294), and `tf state --json`
 * keeps the text (#1293). Issue #91 comes from the sync's store (#3396).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Locator } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { answeringModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { git } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
const REFUSED = 'tf: no agent on #91: a hook or permission rule refused it';

// A checkout with open issue #91 in the store, with `labels`, and its worktree, whose Claude Code settings deny every agent.
const world = async (labels: string[]) => {
  const { cwd, sha } = await checkout(repo);
  const github = await idleGitHub(repo, sha);
  const model = await answeringModel(github.token);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': {
      number: 91,
      title: 'Open and in review',
      body: '',
      state: 'open',
      labels,
      author: 'thekevinbot',
      url: `https://github.com/${repo}/issues/91`,
      createdAt: '2026-12-14T00:00:00Z',
    },
  });
  git(
    cwd,
    'worktree',
    'add',
    '-q',
    path.join(cwd, '.worktrees/issue-91'),
    '-b',
    'issue-91',
  );
  const deny = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'no agents here',
    },
  };
  mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  writeFileSync(
    path.join(cwd, '.claude/settings.json'),
    JSON.stringify({
      permissions: { defaultMode: 'default', allow: ['Agent'] },
      hooks: {
        PreToolUse: [
          {
            matcher: 'Agent',
            hooks: [
              { type: 'command', command: `echo '${JSON.stringify(deny)}'` },
            ],
          },
        ],
      },
    }),
  );
  return {
    cwd,
    github,
    env: {
      ...github.env,
      ...model,
      // A model with effort levels has Claude Code show its effort on the notification bar for about ten seconds after
      // it starts, and tf's line waits behind it.
      ANTHROPIC_MODEL: 'claude-haiku-4-5',
    },
  };
};

let keyed: Awaited<ReturnType<typeof world>>;
let claimed: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  [keyed, claimed] = await Promise.all([world([]), world(['claim'])]);
  return async () => {
    await Promise.all([keyed.github.stop(), claimed.github.stop()]);
  };
});

const shown = (locator: Locator) =>
  vi.waitFor(
    () => {
      if (!locator.isVisible()) {
        throw new Error(`not shown: ${locator}`);
      }
    },
    { timeout: 1000, interval: 10 },
  );

/** A start refused by the hook. */
describe('A refused agent start', () => {
  /** Claude Code refused the agent on #1272 and the pane said only "denied" (#1285); `tf state --json` keeps the hook's text (#1293). */
  test('from the a key names a hook or permission rule on the pane', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd: keyed.cwd,
      env: keyed.env,
    });
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    await shown(term.getByText(REFUSED));
    expect(term.getByText('no agents here').cells).toEqual([]);
    // A refusal's reason was only in Claude Code's debug log; `tf state --json` carries it on the issue (#1293).
    const { stdout } = await promisify(execFile)('tf', ['state', '--json'], {
      cwd: keyed.cwd,
      env: { ...process.env, ...keyed.env },
    });
    const issue = JSON.parse(stdout).issues.find(
      ({ number }: { number: number }) => number === 91,
    );
    expect(issue?.refusal).toMatchObject({
      kind: expect.any(String),
      text: expect.stringContaining('no agents here'),
    });
  });

  /** A start the loop asks for, on a claim, shows the same fixed label as the a key's (#1285, #1294). */
  test('from a claim names a hook or permission rule on the pane', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd: claimed.cwd,
      env: claimed.env,
    });
    await shown(term.getByText(REFUSED));
    expect(term.getByText('no agents here').cells).toEqual([]);
  });
});
