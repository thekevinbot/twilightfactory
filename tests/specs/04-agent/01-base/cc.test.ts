/** 04-agent/01-base, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { loopUnit } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { modTicks } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cpSync } from 'node:fs';
import { vi } from 'vitest';
import { loopJournal } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { specRepo } from '../../../utils-scheduled-to-be-deleted/systemd.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';

/**
 * The a key and /clear on an issue whose agent already finished (#1461).
 */
describe('agent-lifecycle/tf-mod-agent-key-complete', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const claims = (log: string, issue: number) =>
    requestLog(log).some(
      ({ method, url, body }) =>
        method === 'POST' &&
        url.endsWith(`/issues/${issue}/labels`) &&
        body.includes('"claim"'),
    );

  // #91 is labeled claim and complete: its agent ended, and its worktree's state file says so.
  const finishedRepo = async () => {
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    return { cwd, stateFile };
  };

  /** A session reset (/clear) leaves a finished agent alone, so a reset never restarts work that is done (#1461). */
  test('After /clear the mod starts no agent on an issue whose agent finished', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const { cwd, stateFile } = await finishedRepo();
    const env = {
      ...wiremockEnv('claude-code/issue-view-complete', log, 'gho_mod'),

      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      TF_REFRESH_MS: '300',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('/clear');
    await expectTerminal(term.getByText('/clear')).toBeVisible();
    term.write('\r');
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    // Four more clock ticks: the mod has refreshed several times since the reset.
    await modTicks(loopUnit('thekevinscott/twilightfactory'), 4);
    expect(claims(log, 91)).toBe(false);
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      state: 'complete',
    });
  }, 60_000);
});

/** An issue row shows a robot while its agent works (#659). */
describe('oversight/tf-mod-issue-row-robot', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * The row shows at a glance which issues have an agent at work. The fixture records no model answers, so the agent
   * keeps retrying and stays at work (#659).
   */
  test('It shows a robot on an issue row while the agent started on it works', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const term = startClaude(
      terminal,
      await gitRepo(),
      mod,
      { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') },
      { cols: 160 },
    );
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/🤖 +[◐◓◑◒] #91 Open and in review/),
    ).toBeVisible({ timeout: 15_000 });
  }, 60_000);
});

/**
 * Every row of the pane lines up its emoji, dot and text in fixed columns, so the list reads as a table (#961).
 */
describe('oversight/tf-mod-row-columns', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  const column = (
    term: ReturnType<typeof startClaude>,
    text: string | RegExp,
  ) => term.getByText(text).cells[0]?.col;

  // The spinner holds its first frame, so the robot's row reads the same on every draw.
  const start = async (terminal: Parameters<typeof startClaude>[0]) => {
    const { log } = await wiremockRequests();
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      TF_SPIN_FRAME: '0',
    };
    const term = startClaude(terminal, await gitRepo(), mod, env, {
      cols: 160,
    });
    await expectTerminal(
      term.getByText(/#90 Open since last week/),
    ).toBeVisible({ timeout: 15_000 });
    return term;
  };

  /**
   * Starting an agent with `a` on #91, the first row, turns its dot into a spinner beside a robot. The spinner is held to
   * its first frame, and the title must not shift.
   */
  test('The dot spins on a row whose agent is at work', async ({
    terminal,
  }) => {
    const term = await start(terminal);
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/🤖 +◐ #91 Open and in review/),
    ).toBeVisible({ timeout: 15_000 });
    expect(column(term, '#91 Open and in review')).toBe(
      column(term, '#90 Open since last week'),
    );
  }, 60_000);
});

/**
 * The dot spins whenever a live agent owns the row's issue or its pull request, whatever the row's emoji (#995).
 */
describe('oversight/tf-mod-spin-any-icon', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );
  const root = fileURLToPath(new URL('../../../', import.meta.url));

  /**
   * Pull request #92 closes #91. tf asks for an agent on the pull request, which leaves #91 without a robot. The fixture
   * records no model answers, so the agent keeps retrying and stays at work. The spinner holds its first frame.
   */
  test('The dot spins on a row whose pull request has an agent at work, though the row shows no robot', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const repo = specRepo();
    const cwd = gitRepo(repo);
    cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), {
      recursive: true,
    });
    writeFileSync(
      path.join(cwd, '.claude/settings.json'),
      JSON.stringify({
        permissions: { defaultMode: 'default', allow: ['Bash(node:*)'] },
      }),
    );
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd },
    );
    const stateFile = path.join(dir, '.state/pr/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'not-started', tries: 1 }),
    );
    const journal = loopJournal(repo);
    const env = startLoop(cwd, {
      ...wiremockEnv('claude-code/spin-pr-agent', log, 'gho_mod', repo),
      TF_SPIN_FRAME: '0',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 Open and in review/)).toBeVisible({
      timeout: 15_000,
    });
    await journal.write(
      `agent: start ${JSON.stringify({ kind: 'pr', number: 92, dir, stateFile })}`,
    );
    await vi.waitFor(
      () =>
        expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
          state: 'working',
        }),
      { timeout: 20_000 },
    );
    await expectTerminal(
      term.getByText('◐ #91 Open and in review'),
    ).toBeVisible({ timeout: 20_000 });
    // The status row's robot button opens the scheduled agents (#1239); only the issue row's would mark an agent.
    const [issueRow] = term.getByText('#91 Open and in review').cells;
    expect(
      term.getByText('🤖').cells.filter(({ row }) => row === issueRow?.row),
    ).toEqual([]);
  }, 60_000);
});
