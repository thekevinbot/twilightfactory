/**
 * What the pane shows and allows between an issue agent's finish and its pull request: the row says delivering (#1316),
 * and `a` starts no agent over commits tf hasn't pushed (#1184). Seen through Claude Code with tf's mod, with issue #91
 * in the sync's store (#3396).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { checkout } from '../../../utils/repo.ts';
import { git } from '../../../utils/train-git.ts';

const stateFile = (cwd: string) =>
  path.join(cwd, '.worktrees/issue-91/.state/agent/agent.json');

// #91's agent finished with a commit in its worktree, and no pull request is open for it.
const world = async () => {
  const made = await checkout(repo);
  const dir = path.join(made.cwd, '.worktrees/issue-91');
  git(made.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-91');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix');
  mkdirSync(path.dirname(stateFile(made.cwd)), { recursive: true });
  writeFileSync(
    stateFile(made.cwd),
    JSON.stringify({ state: 'complete', tries: 1 }),
  );
  return made;
};

/** An issue whose agent finished with commits tf hasn't delivered yet. */
describe('An issue with undelivered commits', () => {
  const claude = claudePool({ tests: 2, world });

  /** The row says delivering, rather than showing neither an agent nor a pull request (#1316). */
  test('shows delivering on its row', async () => {
    const { seed, term } = claude();
    await seed(openIssue(91, 'Open and in review'));
    await shown(term.getByText(/#91 Open and in review.*delivering/));
  });

  /**
   * Starting another agent there would hold the commit back again, so `a` starts none and leaves the state file for tf
   * to deliver (#1184).
   */
  test('starts no agent on the a key', async () => {
    const { cwd, seed, term } = claude();
    await seed(openIssue(91, 'Open and in review'));
    await shown(term.getByText(/#91 /));
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'));
    term.write('a');
    await shown(term.getByText('tf: no agent on #91: unpushed commits'));
    expect(JSON.parse(readFileSync(stateFile(cwd), 'utf8'))).toEqual({
      state: 'complete',
      tries: 1,
    });
  });
});
