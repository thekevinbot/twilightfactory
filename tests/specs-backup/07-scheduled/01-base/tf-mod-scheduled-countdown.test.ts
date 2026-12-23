/**
 * The mod pane's terminal form of tf's countdown clock (#2952, #2944): the robot button's list of scheduled agents shows,
 * after each agent's next run, a circle that empties as that run nears and the time left beside it.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../../packages/twilight-factory/mod', import.meta.url));
const root = fileURLToPath(new URL('../../../../', import.meta.url));

const DAY_MS = 86_400_000;

// The next fire of `0 22 * * *` after now, in UTC.
const nextFire = () => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 22, 0));
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
};

// The circle for the share of the day left before the next fire, from full to empty, as the clock draws it.
const FACES = ['○', '◔', '◑', '◕', '●'];
const faceFor = (left: number) => FACES[Math.min(FACES.length - 1, Math.round(left * (FACES.length - 1)))] ?? '';

// origin/main holds one agent, nightly daily at 22:00 UTC, that ran at its latest fire.
const withAgent = async () => {
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, 'agents', 'nightly'), { recursive: true });
  writeFileSync(path.join(cwd, 'agents', 'nightly', 'agent.json'), JSON.stringify({ name: 'nightly', cron: '0 22 * * *', label: 'nightly' }));
  writeFileSync(path.join(cwd, 'agents', 'nightly', 'system.md'), '# nightly\n\nSpec brief.\n');
  const state = path.join(cwd, '.worktrees', 'agent-nightly', '.state', 'scheduled', 'agent.json');
  mkdirSync(path.dirname(state), { recursive: true });
  writeFileSync(state, `${JSON.stringify({ state: 'complete', tries: 0, due: new Date(nextFire().getTime() - DAY_MS).toISOString() })}\n`);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args], { cwd, stdio: 'ignore' });
  git('add', 'agents');
  git('commit', '-q', '-m', 'agents');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  cpSync(path.join(root, '.claude/hooks'), path.join(cwd, '.claude/hooks'), { recursive: true });
  return cwd;
};

/**
 * The terminal can't draw the review site's ring, so the clock is a circle glyph that empties in quarters, with the time
 * left in hours or minutes. The day between two fires of a daily cron is the whole.
 */
test("The robot list shows a terminal clock to each scheduled agent's next run", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(
    terminal,
    await withAgent(),
    mod,
    {
      ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
    { cols: 160 },
  );
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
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

  const next = nextFire();
  const shown = `${next.toISOString().slice(0, 10)} 22:00 UTC`;
  const face = faceFor((next.getTime() - Date.now()) / DAY_MS);
  await expectTerminal(term.getByText(new RegExp(`nightly +${shown} +${face} \\d+[mh]\\b`))).toBeVisible({ timeout: 15_000 });
}, 60_000);
