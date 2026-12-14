/**
 * The core of tf's Claude Code mod: the pane it opens, how it starts tf's loop, and what it tells the model (#543). The
 * other tf-mod-* specs each cover one feature on top of these.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { cleanUpUnits, loopUnit, sessionPrefix, specRepo, unitEnvironment, unitShow, units } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// tf's mod, in real Claude Code, in a clone of the repository the fixture answers for.
const start = async (terminal: Parameters<typeof startClaude>[0], cols: number, fixture = 'pr-pane/recent', extra: Record<string, string> = {}) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv(fixture, log, 'gho_mod'), ...extra };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  return { term, log };
};

// One session for the tests that only read the pane or move its ring and hand the keys back (#2933).
const shared = async (terminal: TerminalFactory) => {
  const session = await start(terminal, 160);
  await expectTerminal(session.term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  return session;
};

/** The pane opens by itself in a wide enough terminal. The mod only reads: it sends nothing but GETs to GitHub. */
test('It shows the state of main and the issues in a pane nobody asked for', async ({ terminal }) => {
  const { term, log } = await shared(terminal);
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
  await expectTerminal(term.getByText(/#90 /)).toBeVisible();
  // The mod only reads: it changes nothing on GitHub.
  // The loop the mod starts reads with the mod's token, and GraphQL reads are POSTs.
  expect(
    requestLog(log).filter(
      ({ method, url, body }) => url.includes('api.github.com') && method !== 'GET' && !(url.endsWith('/graphql') && !body.includes('mutation')),
    ),
  ).toEqual([]);
});

/** At 100 columns the pane doesn't open unasked, so the slash command must still open it. */
test('It opens the pane from /twilightfactory in a terminal too narrow to seat it unasked', async ({ terminal }) => {
  const { term } = await start(terminal, 100);
  term.submit('/twilightfactory');
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible();
});

const toModel = ({ url, body }: { url: string; body: string }) => url.includes('/v1/messages') && body.includes('twilight factory');

/**
 * The mod adds tf's context to the session's prompt, so the model knows the repository and the commands to use without
 * being told each time.
 */
test('It tells the model what tf is and how to read its state and file issues', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  term.submit("what's going on?");
  const { body } = await next(toModel);
  expect(body).toContain('This Claude Code session runs beside tf (twilight factory)');
  expect(body).toContain('GitHub repository: thekevinscott/twilightfactory');
  expect(body).toContain('tf status');
  expect(body).toContain('gh issue create');
  expect(body).toContain('Keep replies short.');
});

/** Nothing in tf waits on Kevin, so the prompt tells the model to act and report instead of asking. */
test('It tells the model to act without asking Kevin for permission', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  term.submit("what's going on?");
  const { body } = await next(toModel);
  expect(body).toContain('Never ask Kevin for permission');
});

/**
 * The unit is named for the repo, restarts on a clean exit, and stops once no session's unit wants it. Only GH_TOKEN is
 * passed through by name.
 */
test("It starts tf's loop as a systemd user unit named for the repository, stopped once no unit wants it", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  const cwd = gitRepo(repo);
  const env = wiremockEnv('pr-pane/recent', log, 'gho_mod');
  startClaude(terminal, cwd, mod, env);
  const loop = loopUnit(repo);
  await expect.poll(() => units(repo), { timeout: 15_000 }).toContain(loop);
  // The session's unit names the loop's before systemd-run makes it.
  await expect
    .poll(() => unitShow(loop, 'StopWhenUnneeded', 'Restart', 'RestartUSec', 'WorkingDirectory'), { timeout: 15_000 })
    .toEqual({
      StopWhenUnneeded: 'yes',
      Restart: 'on-success',
      RestartUSec: '1s',
      WorkingDirectory: cwd,
    });
  // systemd shows each command by the path it resolved.
  expect(unitShow(loop, 'ExecStart').ExecStart).toContain(
    `argv[]=${execFileSync('which', ['node'], { encoding: 'utf8' }).trim()} ${path.join(path.dirname(mod), 'dist/cli.js')} run ;`,
  );
  expect(unitEnvironment(loop)).toBe(`GH_TOKEN=${env.GH_TOKEN}`);
});
const ringOn = (term: ReturnType<typeof startClaude>, text: string) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true });

/** ctrl+x tab gives the pane the keys and rings the first row at once; Down moves the ring to the next issue. */
test('It walks the issues in the pane with the arrow keys', async ({ terminal }) => {
  const { term } = await shared(terminal);
  await expectTerminal(term.getByText(/#90 /)).toBeVisible({ timeout: 15_000 });
  // ctrl+x tab gives the pane the keys and rings the first row at once.
  term.write('\x18');
  term.write('\t');
  await ringOn(term, '#91 Open and in review');
  term.write('\x1b[B');
  await ringOn(term, '#90 Open since last week');
  // Leave the shared session as found: ring back on the first row, keys back to the prompt.
  term.write('\x1b[A');
  await ringOn(term, '#91 Open and in review');
  term.write('\x1b');
  await expectTerminal(term.getByText('#91 Open and in review')).toHaveStyle({ reverse: false });
});

/**
 * ctrl+x tab rings the first row at once (#565), so no arrow is needed. The view shows the byline, the body to its last
 * line, and each comment with its author and date.
 */
test('It opens the issue on Enter: its header, body and comments', async ({ terminal }) => {
  const { term } = await start(terminal, 160, 'claude-code/issue-view');
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  // ctrl+x tab rings the first row at once (#565), so no arrow is needed.
  term.write('\x18');
  term.write('\t');
  await ringOn(term, '#91 Open and in review');
  term.write('\r');
  await expectTerminal(term.getByText('thekevinbot · bug')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('Last line of the body')).toBeVisible();
  await expectTerminal(term.getByText('thekevinscott 2026-11-02')).toBeVisible();
  await expectTerminal(term.getByText('Looks right to me')).toBeVisible();
});

/** A title that wrapped would push the next issue down a row and break the table's columns. */
test('It cuts a long issue title to one row of the pane', async ({ terminal }) => {
  const { term } = await start(terminal, 160, 'tf-mod/long-title');
  await expectTerminal(term.getByText(/#90 /)).toBeVisible({ timeout: 15_000 });
  const [long] = term.getByText('#91 A title long enough').cells;
  const [next] = term.getByText('#90 Open since last week').cells;
  expect(next.row).toBe(long.row + 1);
  expect(term.getByText('further down the pane than it belongs').cells).toEqual([]);
});

/** An issue with an open pull request shows 🏷️ and a full dot; an unclaimed one shows an empty dot. */
test("It heads each issue with the icon of its state in tf's issue machine", async ({ terminal }) => {
  const { term } = await start(terminal, 160, 'tf-mod/issue-states');
  await expectTerminal(term.getByText(/🏷️ +● #91 Open and in review/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/◯ #90 Open since last week/)).toBeVisible();
});

/**
 * The session's unit tails /dev/null until Claude Code's pid exits, and wants the loop's unit. It starts first, so the
 * loop is wanted from the moment it starts and stops after the last session.
 */
test('It starts a unit that lives as long as this Claude Code process and wants the loop, so the loop stops after the last session exits', async ({
  terminal,
}) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  cleanUpUnits(repo);
  startClaude(terminal, gitRepo(repo), mod, wiremockEnv('pr-pane/recent', log, 'gho_mod'));
  const loop = loopUnit(repo);
  await expect.poll(() => units(repo), { timeout: 15_000 }).toContain(loop);
  const [session = ''] = units(repo).filter(name => name.startsWith(sessionPrefix(repo)));
  const pid = session.slice(sessionPrefix(repo).length).replace(/\.service$/, '');
  expect(unitShow(session, 'Wants', 'ExecStart')).toEqual({
    Wants: loop,
    ExecStart: expect.stringContaining(`argv[]=${execFileSync('which', ['tail'], { encoding: 'utf8' }).trim()} --pid=${pid} -f /dev/null ;`),
  });
  expect(readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')).toContain('--plugin-dir');
  // The session's unit goes first, so the loop is wanted from the moment it starts.
  const started = (name: string) => Number(unitShow(name, 'ActiveEnterTimestampMonotonic').ActiveEnterTimestampMonotonic);
  expect(started(session)).toBeLessThanOrEqual(started(loop));
});

/**
 * #51 and #55 merged and edited specs. Test changes are checked in the review step instead (#747). The loop's journal says
 * GitHub changed three times, so the mod refreshes four times (#749).
 */
test('It starts no spec reviewer on a merged pull request that edits a spec', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  startClaude(terminal, await gitRepo(), mod, wiremockEnv('tf-mod/merged-spec-edit', log, 'gho_mod'), { cols: 160 });
  const stateReads = () => requestLog(log).filter(({ method, url }) => method === 'GET' && url.includes('/actions/workflows/tests.yml/runs')).length;
  await expect.poll(stateReads, { timeout: 30_000 }).toBeGreaterThan(0);
  const seen = stateReads();
  await expect.poll(stateReads, { timeout: 30_000 }).toBeGreaterThanOrEqual(seen + 3);
  expect(requestLog(log).filter(({ url, body }) => url.includes('/v1/messages') && /Pull request #5[15]\b/.test(String(body)))).toEqual([]);
  expect(requestLog(log).filter(({ url, body }) => url.includes('api.github.com/graphql') && String(body).includes('MergedPullRequests'))).toEqual([]);
  expect(requestLog(log).filter(({ method, url }) => method === 'POST' && url.includes('/comments'))).toEqual([]);
}, 60_000);

/**
 * tf comments on an issue when it asks Kevin: on #90, whose agent's worktree is there with no agent in it. Issue #93, for
 * a failing main, carries the same comment, but its fixer never waits on Kevin (#1481).
 */
test('It shows the question icon on the issues tf asked Kevin about, and never on a red issue', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('tf-mod/needs-kevin', log, 'gho_mod') };
  const cwd = await gitRepo();
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'issue-90', '.worktrees/issue-90'], { cwd, stdio: 'ignore' });
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/🙋 +● #90 Open since last week/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/🏷️ +● #91 Open and in review/)).toBeVisible();
  await expectTerminal(term.getByText(/#93 Main fails at aaa/)).toBeVisible();
  expect(term.getByText(/🙋 +● #93 Main fails at aaa/).cells).toEqual([]);
});

/**
 * A notice that names an issue, such as a conflict on #91, stays out of the chat, and raw journal lines like `main: STOP` never show.
 */
// It feeds the loop's journal lines no real loop prints; skipped until it is rewritten against the real loop.
test.skip("It shows tf's notices that name no issue in the chat, and leaves the rest out", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const journal = path.join(mkdtempSync(path.join(tmpdir(), 'tf-journal-')), 'journal');
  writeFileSync(journal, ['main: STOP', 'notice: pulled main to abc1234', 'notice: #91 has conflicts: started the conflict resolver', ''].join('\n'));
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), TF_JOURNAL: journal };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 100 });
  await expectTerminal(term.getByText('tf: pulled main to abc1234')).toBeVisible({ timeout: 15_000 });
  expect(term.getByText('has conflicts').cells).toEqual([]);
  expect(term.getByText('main: STOP').cells).toEqual([]);
});

/**
 * #41 and #40 are open, then both close at once, and the loop's journal says GitHub changed (#749); #39 stays open.
 * COLORTERM is set so Claude Code draws the exact purple rather than the 256-colour palette's.
 */
test('It keeps a merged issue as a purple row, then fades it out of the pane', async ({ terminal }) => {
  const hold = 1500;
  const fade = 1500;
  // Without COLORTERM, Claude Code rounds the purple to the 256-colour palette.
  const env = { COLORTERM: 'truecolor', TF_FADE_HOLD_MS: String(hold), TF_FADE_MS: String(fade) };
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  // The loop says GitHub changed once per burst and again a dozen watches later, so the watch runs fast here (#1139).
  writeFileSync(path.join(cwd, '.twilightfactory.local.toml'), 'watch_ms = 200\n');
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('pr-pane/fading', log, 'gho_mod'), ...env }, { cols: 160 });
  await expectTerminal(term.getByText(/#41 Merges second/)).toBeVisible({ timeout: 15_000 });
  wiremockEnv('pr-pane/fading-merged', log);
  await expectTerminal(term.getByText(/✅ +● #41 Merges second/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/✅ +● #40 Merges first/)).toBeVisible();
  await expectTerminal(term.getByText('Merges second')).toHaveFgColor('a371f7');
  await expectTerminal(term.getByText('Merges second')).notToBeVisible({ timeout: (hold + fade) * 3 });
  await expectTerminal(term.getByText('Merges first')).notToBeVisible();
  await expectTerminal(term.getByText(/#39 Stays open/)).toBeVisible();
}, 40_000);

/** pr-pane/many has 12 open issues, #112 down to #101, and all of them must show without scrolling. */
test('It opens the pane tall enough to show every issue, not a third of the terminal', async ({ terminal }) => {
  // pr-pane/many has 12 open issues, #112 down to #101.
  const { term } = await start(terminal, 160, 'pr-pane/many');
  await expectTerminal(term.getByText(/#112 /)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#101 /)).toBeVisible();
});

/** `a` in the issue view adds .worktrees/issue-91 and sends the agent its task with the issue's URL. */
test('It starts an agent on the open issue from its start agent button, in a worktree of its own', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const cwd = await gitRepo();
  const term = startClaude(terminal, cwd, mod, { ...wiremockEnv('claude-code/issue-view', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, '#91 Open and in review');
  term.write('\r');
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  const toAgent = ({ url, body: sent }: { url: string; body: string }) => url.includes('/v1/messages') && sent.includes('Work on issue #91');
  const { body } = await next(toAgent);
  expect(body).toContain('https://github.com/thekevinscott/twilightfactory/issues/91');
  expect(existsSync(path.join(cwd, '.worktrees/issue-91'))).toBe(true);
}, 60_000);
