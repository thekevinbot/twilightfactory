/** 04-agent/04-deliver, seen through Claude Code with tf's mod. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { expect } from 'vitest';
import { startClaude } from '../../../utils-scheduled-to-be-deleted/claude-code.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { opens } from '../../../utils-scheduled-to-be-deleted/pane.ts';
import { describe } from 'vitest';
import { test } from 'curtaincall-cli/vitest';

/** The mod starts no agent on an issue whose commits tf has not pushed yet (#1184). */
describe('agent-lifecycle/tf-mod-agent-undelivered', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * An agent on #91 committed and finished, and tf has not pushed its commit yet. Starting another agent there would
   * hold the commit back again, so the mod starts none and leaves the state file for tf to deliver (#1184).
   */
  test("Starting an agent on an issue with commits tf hasn't pushed starts none", async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'fix',
      ],
      { cwd: dir, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(term.getByText(/#91 /)).toBeVisible({
      timeout: 15_000,
    });
    term.write('\x18');
    term.write('\t');
    await expectTerminal(term.getByText('a start an agent')).toBeVisible({
      timeout: 15_000,
    });
    await opens(term, 91);
    await expectTerminal(term.getByText('start agent')).toBeVisible({
      timeout: 15_000,
    });
    term.write('a');
    await expectTerminal(
      term.getByText(/tf: (?:no )?agent on #91/),
    ).toBeVisible({ timeout: 15_000 });
    await expectTerminal(
      term.getByText('tf: no agent on #91: unpushed commits'),
    ).toBeVisible();
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual({
      state: 'complete',
      tries: 1,
    });
  }, 60_000);
});

/** An issue row shows delivering between an agent's finish and its pull request (#1316). */
describe('oversight/tf-mod-delivering', () => {
  const mod = fileURLToPath(
    new URL('../../../packages/twilight-factory/mod', import.meta.url),
  );

  /**
   * #91's agent finished with a commit and tf has not opened its pull request yet. The row says so, rather than showing
   * neither an agent nor a pull request (#1316).
   */
  test('An issue whose finished agent left commits with no pull request yet shows delivering', async ({
    terminal,
  }) => {
    const { log } = await wiremockRequests();
    const cwd = await gitRepo();
    const dir = path.join(cwd, '.worktrees/issue-91');
    execFileSync(
      'git',
      ['worktree', 'add', '-q', dir, '-b', 'issue-91', 'origin/main'],
      { cwd, stdio: 'ignore' },
    );
    execFileSync(
      'git',
      [
        '-c',
        'user.name=tf',
        '-c',
        'user.email=tf@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'fix',
      ],
      { cwd: dir, stdio: 'ignore' },
    );
    const stateFile = path.join(dir, '.state/agent/agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ state: 'complete', tries: 1 }));
    const env = {
      ...wiremockEnv('claude-code/issue-view', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
    await expectTerminal(
      term.getByText(/#91 Open and in review.*delivering/),
    ).toBeVisible({ timeout: 15_000 });
  }, 60_000);
});
