/**
 * A robot button in the status row lists the scheduled agents in `agents/<name>/agent.json` with their next run, and runs one
 * now (#1239). Running one now asks tf's loop for the run, so it is delivered as a cron run is (#1253).
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

const BRIEF = 'Spec brief: read README.md and report what is stale.';

type Term = ReturnType<typeof startClaude>;

// The next fire of `M H * * *` after now, read in UTC, as the drilldown shows it.
const nextDaily = (hour: number) => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0));
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return `${next.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:00 UTC`;
};

// The last fire of `0 H * * *` at or before now, in UTC.
const lastDaily = (hour: number) => {
  const now = new Date();
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0));
  if (last.getTime() > now.getTime()) {
    last.setUTCDate(last.getUTCDate() - 1);
  }
  return last.toISOString();
};

const stateFile = (cwd: string, name: string) => path.join(cwd, '.worktrees', `agent-${name}`, '.state', 'scheduled', 'agent.json');

// origin/main holds two agents, qa daily at 03:00 UTC and nightly daily at 22:00 UTC. Each ran before: its worktree
// keeps the state file of a finished run, due at its latest fire. A new agent counts as due, so without one tf's loop,
// which ticks scheduled agents (#1251), would start a run at a random point while the spec presses keys (#2868).
const withAgents = async () => {
  const cwd = await gitRepo();
  for (const [name, hour] of [
    ['nightly', 22],
    ['qa', 3],
  ] as const) {
    mkdirSync(path.join(cwd, 'agents', name), { recursive: true });
    writeFileSync(path.join(cwd, 'agents', name, 'agent.json'), JSON.stringify({ name, cron: `0 ${hour} * * *`, label: name }));
    writeFileSync(path.join(cwd, 'agents', name, 'system.md'), `# ${name}\n\n${BRIEF} (${name})\n`);
    mkdirSync(path.dirname(stateFile(cwd, name)), { recursive: true });
    writeFileSync(stateFile(cwd, name), `${JSON.stringify({ state: 'complete', tries: 0, due: lastDaily(hour) })}\n`);
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, stdio: 'ignore' });
  git('add', 'agents');
  git('commit', '-q', '-m', 'agents');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), { recursive: true });
  return cwd;
};

const start = (terminal: Parameters<typeof startClaude>[0], cwd: string, log: string, extra: Record<string, string> = {}) =>
  startClaude(
    terminal,
    cwd,
    mod,
    {
      ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod'),

      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ...extra,
    },
    { cols: 160 },
  );

// Up from the first issue to the status, then right past review and release to the robot button. The command bar shows
// while an issue row holds the ring and goes when Up leaves the list. Callers check the agents it lists, which only
// the robot's popover does.
const openAgents = async (term: Term) => {
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).notToBeVisible({ timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/(?<=review +)release/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/🤖(?= +⚙)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('Esc close')).toBeVisible({ timeout: 15_000 });
};

// Claude Code's question dialog drops answer keys read within a grace of the frame that draws it: 150 ms, or 600 ms when
// it comes back from behind the prompt or a field. Nothing on screen marks the grace's end, so Enter goes again until
// the dialog closes (#3465).
const answerDialog = async (term: Term, option: string) => {
  for (let tries = 0; tries < 5; tries += 1) {
    term.write('\r');
    const closed = await expectTerminal(term.getByText(option))
      .notToBeVisible({ timeout: 700 })
      .then(
        () => true,
        () => false,
      );
    if (closed) {
      return;
    }
  }
  await expectTerminal(term.getByText(option)).notToBeVisible();
};

const shared = async (terminal: TerminalFactory) => {
  const { log } = await wiremockRequests();
  const term = start(terminal, await withAgents(), log);
  await expectTerminal(term.getByText(/release +🤖 +⚙/)).toBeVisible({ timeout: 15_000 });
  return { term };
};

/** The repo holds two scheduled agents, qa and nightly; the button sits in a fixed place on the status row. */
test('The status row shows a robot button between release and settings', async ({ terminal }) => {
  const { term } = await shared(terminal);
  await expectTerminal(term.getByText(/release +🤖 +⚙/)).toBeVisible({ timeout: 15_000 });
}, 60_000);

/**
 * Each agent's next run is the next fire of its cron, shown in UTC. Esc closes the list and leaves the ring on the
 * button, so Enter opens the list again; a second Esc hands the keys back to the prompt.
 */
test.skip('Enter on the robot button lists each scheduled agent with its next run, and Esc closes it', async ({ terminal }) => {
  const { term } = await shared(terminal);
  await openAgents(term);
  await expectTerminal(term.getByText(new RegExp(`nightly +${nextDaily(22)}`))).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(new RegExp(`qa +${nextDaily(3)}`))).toBeVisible();
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('🤖')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText(new RegExp(`nightly +${nextDaily(22)}`))).toBeVisible({ timeout: 15_000 });
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('🤖')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  // Hand the keys back to the prompt, as the shared session started.
  term.write('\x1b');
  await expectTerminal(term.getByText(/🤖(?= +⚙)/)).toHaveStyle({ reverse: false }, { timeout: 15_000 });
  term.write('ringoff');
  await expectTerminal(term.getByText('❯ ringoff')).toBeVisible({ timeout: 15_000 });
  term.write('\x7f'.repeat('ringoff'.length));
  await expectTerminal(term.getByText('ringoff')).notToBeVisible({ timeout: 15_000 });
}, 60_000);

/** An agent with `"active": false` reads as off in the list, in place of a next run its cron won't start (#2347). */
test('The robot list shows an inactive agent as off', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await withAgents();
  writeFileSync(path.join(cwd, 'agents', 'nightly', 'agent.json'), JSON.stringify({ name: 'nightly', cron: '0 22 * * *', label: 'nightly', active: false }));
  const term = start(terminal, cwd, log);
  await openAgents(term);
  await expectTerminal(term.getByText(/nightly +off\b/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(new RegExp(`qa +${nextDaily(3)}`))).toBeVisible();
}, 60_000);

/**
 * Run clears the `due` on qa's state file, and a state file with no `due` counts as due, so the scheduled machine starts
 * the run on tf's next tick. The mod itself sends no prompt for qa (#1253).
 */
test("Down rings a scheduled agent, and Enter on it asks to run it now; Run marks it due for tf's loop and starts nothing itself", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await withAgents();
  const qaState = stateFile(cwd, 'qa');
  const term = start(terminal, cwd, log, { TF_REFRESH_MS: '300' });
  await openAgents(term);
  await expectTerminal(term.getByText(/qa +\d{4}-/)).toBeVisible({ timeout: 15_000 });
  // The popover rings its Esc hint a moment after it draws.
  await expectTerminal(term.getByText('Esc close')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  // Esc close, then nightly, then qa: the list is in name order.
  term.write('\x1b[B');
  await expectTerminal(term.getByText(/nightly(?= +\d{4}-)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[B');
  await expectTerminal(term.getByText(/qa(?= +\d{4}-)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('Run qa now?')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('❯ 1. Run')).toBeVisible();
  await answerDialog(term, '❯ 1. Run');
  // A state file with no `due` counts as due, so the scheduled machine starts the run on tf's next tick.
  await expect.poll(() => JSON.parse(readFileSync(qaState, 'utf8')), { timeout: 15_000 }).toEqual({ state: 'complete', tries: 0 });
  // Five refreshes of the mod: a prompt it sent for Run would have gone by then.
  await modTicks(loopUnit('thekevinscott/twilightfactory'), 5);
  expect(requestLog(log).some(({ body }) => body.includes(`${BRIEF} (qa)`))).toBe(false);
}, 60_000);
