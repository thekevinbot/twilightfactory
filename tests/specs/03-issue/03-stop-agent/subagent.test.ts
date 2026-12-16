/**
 * tf's mod carries out tf's stop for an issue's agent: it stops the `issue #N` subagent and drops its pid from the state
 * file, so tf sees no live agent and can start one again (#805, #817). The model never answers here, which is the case
 * #2068 came from. Seen through Claude Code with tf's mod, with the issue in the sync's store (#3396).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'curtaincall-cli/vitest';
import { beforeAll, describe, expect, vi } from 'vitest';
import { FULL_WIDTH } from '../../../config.ts';
import { startClaude } from '../../../utils/claude-code.ts';
import { idleGitHub } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';
import { mainRun, seedStore } from '../../../utils/store.ts';
import { git } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const issue = (labels: string[]) => ({
  number: 91,
  title: 'Widget',
  body: '',
  state: 'open',
  labels,
  author: 'thekevinbot',
  url: `https://github.com/${repo}/issues/91`,
  createdAt: '2026-12-14T00:00:00Z',
});

let cwd: string;
let github: Awaited<ReturnType<typeof idleGitHub>>;
beforeAll(async () => {
  const made = await checkout(repo);
  ({ cwd } = made);
  const { sha } = made;
  github = await idleGitHub(repo, sha);
  await seedStore(cwd, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'issues/91.json': issue(['claim']),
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
  return () => github.stop();
});

/** Issue #91 is claimed, so its subagent starts, then it is iceboxed. */
describe("Stopping an issue's subagent", () => {
  /**
   * The subagent's pid is in the state file while it works and gone once tf stops it, before the model ever answers
   * (#2068), and the row drops its robot with it (#1334).
   */
  test('A stopped subagent drops its pid from the state file and its robot from the row', async ({
    terminal,
  }) => {
    const term = await startClaude(terminal, FULL_WIDTH, {
      cwd,
      env: github.env,
    });
    const stateFile = path.join(
      cwd,
      '.worktrees/issue-91/.state/agent/agent.json',
    );
    const pid = () =>
      existsSync(stateFile)
        ? JSON.parse(readFileSync(stateFile, 'utf8')).pid
        : undefined;
    await vi.waitFor(
      () => {
        if (pid() === undefined) {
          throw new Error('no pid yet');
        }
      },
      { timeout: 900, interval: 10 },
    );
    await seedStore(cwd, { 'issues/91.json': issue(['claim', 'icebox']) });
    await vi.waitFor(
      () => {
        if (pid() !== undefined) {
          throw new Error('pid kept');
        }
        if (term.getByText(/🤖 +[◐◓◑◒] #91 /).isVisible()) {
          throw new Error('robot kept');
        }
      },
      { timeout: 900, interval: 10 },
    );
    expect(pid()).toBeUndefined();
  });
});
