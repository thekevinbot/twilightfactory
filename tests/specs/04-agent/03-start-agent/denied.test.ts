/**
 * What tf shows when Claude Code refuses the agent it starts: a PreToolUse hook here denies the Agent tool. The pane
 * names the kind of refusal with a fixed label, never the hook's own text (#1285, #835, #1294), and `tf state --json`
 * keeps the text (#1293). Issue #91 comes from the sync's store (#3396).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';
import { git } from '../../../utils/train-git.ts';

const REFUSED = 'tf: no agent on #91: a hook or permission rule refused it';

// A checkout with issue #91's worktree, whose Claude Code settings deny every agent.
const world = async () => {
  const made = await checkout(repo);
  const { cwd } = made;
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
  return made;
};

/** A start refused by the hook. */
describe('A refused agent start', () => {
  const claude = claudePool({ tests: 2, modelDelayMs: 0, world });

  /** Claude Code refused the agent on #1272 and the pane said only "denied" (#1285); `tf state --json` keeps the hook's text (#1293). */
  test('from the a key names a hook or permission rule on the pane', async () => {
    const { cwd, env, seed, term } = claude();
    await seed(openIssue(91, 'Open and in review'));
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    await shown(term.getByText(REFUSED));
    expect(term.getByText('no agents here').cells).toEqual([]);
    // A refusal's reason was only in Claude Code's debug log; `tf state --json` carries it on the issue (#1293).
    const { stdout } = await promisify(execFile)('tf', ['state', '--json'], {
      cwd,
      env: { ...process.env, ...env },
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
  test('from a claim names a hook or permission rule on the pane', async () => {
    const { seed, term } = claude();
    await seed(openIssue(91, 'Open and in review'));
    await shown(term.getByText(/#91 /));
    await seed(openIssue(91, 'Open and in review', { labels: ['claim'] }));
    await shown(term.getByText(REFUSED));
    expect(term.getByText('no agents here').cells).toEqual([]);
  });
});
