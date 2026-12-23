/**
 * The robot popover's run-now refuses a scheduled agent while Claude Code lists a live subagent for it (#2129). tf's loop
 * can't see the session's subagents, so its run-now route goes only by the state file (#2118); the mod checks first.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { loopJournal, specRepo } from '../../../utils/systemd.ts';
import { startLoop } from '../../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../../packages/twilight-factory/mod', import.meta.url));
const root = fileURLToPath(new URL('../../../../', import.meta.url));

// Claude Code's question dialog drops answer keys read within a grace of the frame that draws it: 150 ms, or 600 ms when
// it comes back from behind the prompt or a field. Nothing on screen marks the grace's end, so Enter goes again until
// the dialog closes (#3465).
const answerDialog = async (term: ReturnType<typeof startClaude>, option: string) => {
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

// origin/main holds qa, daily at 03:00 UTC, and the session's settings allow no tools, so its subagent does nothing.
const withAgent = (repo: string) => {
  const cwd = gitRepo(repo);
  mkdirSync(path.join(cwd, 'agents', 'qa'), { recursive: true });
  writeFileSync(path.join(cwd, 'agents', 'qa', 'agent.json'), JSON.stringify({ name: 'qa', cron: '0 3 * * *', label: 'qa' }));
  writeFileSync(path.join(cwd, 'agents', 'qa', 'system.md'), '# qa\n\nSpec brief: read README.md and report what is stale.\n');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, stdio: 'ignore' });
  git('add', 'agents');
  git('commit', '-q', '-m', 'agents');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), { recursive: true });
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: [] } }));
  return cwd;
};

// The last fire of `0 3 * * *` at or before now, in UTC.
const lastFire = () => {
  const now = new Date();
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 0));
  if (last.getTime() > now.getTime()) {
    last.setUTCDate(last.getUTCDate() - 1);
  }
  return last.toISOString();
};

/**
 * tf starts qa's subagent, and the fixture's model never answers it, so it stays live (#2046). Its state file then says
 * complete, as a stale or hand-edited one can. Run now must keep that file's `due`, so tf's loop queues no second run,
 * and say qa is already running (#2129).
 */
test('Run now on a scheduled agent whose subagent is live says it is already running and leaves its state file alone', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const repo = specRepo();
  const cwd = withAgent(repo);
  const journal = loopJournal(repo);
  const env = startLoop(cwd, { ...wiremockEnv('tf-mod/scheduled-run-live', log, 'gho_mod', repo), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 20_000 });

  const dir = path.join(cwd, '.worktrees/agent-qa');
  execFileSync('git', ['worktree', 'add', '-q', dir, '-b', 'agent-qa', 'origin/main'], { cwd });
  const stateFile = path.join(dir, '.state/scheduled/agent.json');
  mkdirSync(path.dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ state: 'not-started', tries: 0 }));
  await journal.write(`agent: start ${JSON.stringify({ kind: 'agent', name: 'qa', dir, stateFile })}`);
  await expect.poll(() => JSON.parse(readFileSync(stateFile, 'utf8')), { timeout: 20_000 }).toMatchObject({ state: 'working' });
  await expectTerminal(term.getByText(/agent qa/)).toBeVisible({ timeout: 20_000 });
  const complete = { state: 'complete', tries: 0, due: lastFire() };
  writeFileSync(stateFile, `${JSON.stringify(complete)}\n`);

  // The command bar shows while an issue row holds the ring and goes when Up leaves the list for the status.
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('x close')).notToBeVisible({ timeout: 15_000 });
  // Right past review and release to the robot; only its popover lists the agents checked below.
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/review(?= +release)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/(?<=review +)release/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[C');
  await expectTerminal(term.getByText(/🤖(?= +⚙)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('Esc close')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/qa +\d{4}-/)).toBeVisible({ timeout: 15_000 });
  // The popover rings its Esc hint a moment after it draws.
  await expectTerminal(term.getByText('Esc close')).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\x1b[B');
  await expectTerminal(term.getByText(/qa(?= +\d{4}-)/)).toHaveStyle({ reverse: true }, { timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText('Run qa now?')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('❯ 1. Run')).toBeVisible();
  await answerDialog(term, '❯ 1. Run');
  await expectTerminal(term.getByText('tf: qa is already running')).toBeVisible({ timeout: 15_000 });
  expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toEqual(complete);
}, 90_000);
