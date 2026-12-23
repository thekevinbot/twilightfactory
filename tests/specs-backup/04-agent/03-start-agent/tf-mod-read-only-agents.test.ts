/**
 * Each refresh the mod could start an agent on; a session that isn't the active one starts none (#625).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../../utils/claude-code.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { loopJournal, loopUnit, modTicks, olderSession, specRepo } from '../../../utils/systemd.ts';
import { startLoop } from '../../../utils/tf.ts';
import { requestLog, wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';

const mod = fileURLToPath(new URL('../../../../packages/twilight-factory/mod', import.meta.url));

const REFUSED = 'read-only: another session is active';
// A session started while an older one of the repository runs, which the loop then refuses every write (#625). The
// loop runs apart from the mod, so its own writes, such as a red run's issue (#2464), aren't the session's. No loop says
// GitHub changed, so the clock runs fast to refresh.
const startBehindOlder = async (terminal: TerminalFactory, fixture: string, repo = specRepo(), cwd = gitRepo(repo)) => {
  const { log } = await wiremockRequests();
  olderSession(repo);
  loopJournal(repo);
  const term = startClaude(terminal, cwd, mod, startLoop(cwd, { ...wiremockEnv(fixture, log, 'gho_mod', repo), TF_REFRESH_MS: '500' }), { cols: 160 });
  await expectTerminal(term.getByText(REFUSED)).toBeVisible({ timeout: 20_000 });
  return { term, log, cwd, repo };
};

// A GraphQL query is a POST too; only a mutation writes.
const githubWrites = (log: string) =>
  requestLog(log).filter(
    ({ method, url, body }) => url.includes('api.github.com') && method !== 'GET' && !(url.endsWith('/graphql') && !body.includes('mutation')),
  );

// Three more refreshes, every one of which would have started the agent in the active session.
const afterRefreshes = (repo: string) => modTicks(loopUnit(repo), 3);

const toModel = (text: string) => (log: string) => requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && body.includes(text));

const worktrees = (cwd: string) => (existsSync(path.join(cwd, '.worktrees')) ? readdirSync(path.join(cwd, '.worktrees')) : []);

/**
 * Issue #91 has a worktree with no agent running, which the active session would restart. After three refreshes there is
 * no model call for it and no GitHub write.
 */
test('A read-only session starts no new agent in an issue worktree whose agent stopped, and counts none', async ({ terminal }) => {
  const repo = specRepo();
  const cwd = gitRepo(repo);
  execFileSync('git', ['worktree', 'add', '-q', '.worktrees/issue-91', '-b', 'issue-91', 'origin/main'], { cwd });
  const { log } = await startBehindOlder(terminal, 'tf-mod/follow-up', repo, cwd);
  await afterRefreshes(repo);
  expect(toModel('Work on issue #91')(log)).toEqual([]);
  expect(githubWrites(log)).toEqual([]);
}, 60_000);

/**
 * The active session would start a conflict resolver on this pull request. A read-only one sends no resolver prompt and
 * writes nothing to GitHub.
 */
test('A read-only session neither marks nor resolves a conflicting pull request', async ({ terminal }) => {
  const { log, repo } = await startBehindOlder(terminal, 'tf-mod/conflicted');
  await afterRefreshes(repo);
  expect(toModel('conflicts with its base')(log)).toEqual([]);
  expect(githubWrites(log)).toEqual([]);
}, 60_000);

/** A failing run on main once started a fixer. A read-only session must not start one, nor add a worktree for it. */
test('A read-only session starts no red fixer and adds no worktree when a run on main fails', async ({ terminal }) => {
  const { log, cwd, repo } = await startBehindOlder(terminal, 'red-fixer/red');
  await afterRefreshes(repo);
  expect(toModel('Main is red.')(log)).toEqual([]);
  expect(worktrees(cwd)).toEqual([]);
  expect(githubWrites(log)).toEqual([]);
}, 60_000);
