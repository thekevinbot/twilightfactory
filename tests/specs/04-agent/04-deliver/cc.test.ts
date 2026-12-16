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
import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach } from 'vitest';
import { requestLog } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { runtimeDir } from '../../../utils-scheduled-to-be-deleted/tf.ts';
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

/**
 * Delivery when a pull request's agent and its issue share a worktree (#1768). Run through `tf run` on a repo whose origin
 * is a local bare repo, under a path GitHub's name still reads from, so tf's push lands where the spec can read it (#2370).
 */
describe('merging/shared-worktree-delivery', () => {
  const API = 'api.github.com/repos/thekevinscott/twilightfactory';

  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const child of children.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();

  const write = (file: string, body: unknown) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  };

  const fixture = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-shared-delivery-'));
    const answers: Record<string, unknown> = {
      [`${API}/issues.json`]: [
        {
          number: 12,
          node_id: 'I_12',
          title: 'Issue 12',
          body: '',
          html_url:
            'https://github.com/thekevinscott/twilightfactory/issues/12',
          state: 'open',
          user: { login: 'kevin' },
          labels: [{ name: 'claim' }, { name: 'red' }],
          comments: 0,
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-11-01T00:00:00Z',
          closed_at: null,
        },
      ],
      [`${API}/pulls.json`]: [
        {
          number: 40,
          node_id: 'PR_40',
          title: 'Pull request 40',
          body: null,
          head: { ref: 'issue-12', sha: 'abc' },
          base: { ref: 'main' },
          html_url: 'https://github.com/thekevinscott/twilightfactory/pull/40',
          draft: false,
          user: { login: 'thekevinbot' },
          auto_merge: null,
          labels: [],
          created_at: '2020-01-01T00:00:00Z',
          updated_at: '2020-01-01T00:00:00Z',
        },
      ],
      [`${API}/issues/12/comments.json`]: [],
      [`${API}/issues/40/comments.json`]: [],
      [`${API}/pulls/40.json`]: { mergeable_state: 'blocked' },
      [`${API}/actions/workflows/tests.yml/runs.json`]: {
        total_count: 0,
        workflow_runs: [],
      },
      'api.github.com/graphql.json': { data: {} },
      'api.github.com/graphql#Conflicts.json': {
        data: {
          repository: {
            pullRequests: { nodes: [{ number: 40, mergeable: 'MERGEABLE' }] },
          },
        },
      },
    };
    for (const [file, answer] of Object.entries(answers)) {
      write(path.join(dir, file), answer);
    }
    return dir;
  };

  // A checkout whose origin is a bare repo at `.../github.com/thekevinscott/twilightfactory.git`, with the issue's worktree
  // pushed and one commit ahead of origin.
  const checkout = async () => {
    const root = await buildCheckout();
    return {
      cwd: path.join(root, 'checkout'),
      origin: path.join(
        root,
        'github.com',
        'thekevinscott',
        'twilightfactory.git',
      ),
    };
  };

  const buildCheckout = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tf-shared-delivery-'));
    const origin = path.join(
      root,
      'github.com',
      'thekevinscott',
      'twilightfactory.git',
    );
    const cwd = path.join(root, 'checkout');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', cwd);
    git(cwd, 'remote', 'add', 'origin', origin);
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(cwd, 'push', '-q', 'origin', 'main');
    git(cwd, 'fetch', '-q', 'origin');
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    git(cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12');
    git(dir, 'push', '-q', '-u', 'origin', 'issue-12');
    write(path.join(dir, 'change.txt'), 'change\n');
    git(dir, 'add', 'change.txt');
    git(dir, 'commit', '-q', '-m', 'Fix the failing spec');
    return root;
  };

  const conflictQueries = (log: string) =>
    (requestLog(log) as { url: string; body: unknown }[]).filter(
      ({ url, body }) =>
        url.endsWith('/graphql') && String(body).includes('query Conflicts'),
    ).length;

  const poll = { timeout: 30_000, interval: 50 };

  /**
   * The issue's machine once pushed the PR agent's commits, so the PR's machine found none and posted "The agent finished with no
   * commits". Now the issue side pushes nothing, and the PR's machine delivers its own agent's commits without a comment (#1768).
   */
  test("A pull request agent's finished commits are pushed by its own machine, which posts no comment", async () => {
    const { cwd, origin } = await checkout();
    const dir = path.join(cwd, '.worktrees', 'issue-12');
    write(path.join(dir, '.state/.gitignore'), '*\n');
    write(path.join(dir, '.state/agent/agent.json'), {
      state: 'complete',
      tries: 1,
    });
    write(path.join(dir, '.state/pr/agent.json'), {
      state: 'complete',
      tries: 1,
    });

    const { log } = await wiremockRequests();
    const env = {
      ...process.env,
      ...wiremockEnv(fixture(), log, 'gho_shared_delivery'),

      TF_WATCH_MS: '200',
      TF_REFRESH_MS: '200',
      XDG_RUNTIME_DIR: runtimeDir(),
    };
    children.push(
      spawn(cli[0], [...cli.slice(1), 'run'], { cwd, env, stdio: 'ignore' }),
    );
    await expect
      .poll(() => git(origin, 'log', '-1', '--format=%s', 'issue-12'), poll)
      .toBe('Fix the failing spec');
    // Two more ticks, so a comment the pull request's machine would post after the push has had its chance.
    const after = conflictQueries(log);
    await expect
      .poll(() => conflictQueries(log), poll)
      .toBeGreaterThan(after + 1);
    expect(
      (requestLog(log) as { method: string; url: string }[]).filter(
        ({ method, url }) =>
          method === 'POST' && /\/issues\/(?:12|40)\/comments/.test(url),
      ),
    ).toEqual([]);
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
