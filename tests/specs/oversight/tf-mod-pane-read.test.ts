/**
 * The mod pane reads its snapshot from tf's loop at /pane, the one read the review site's browser copy draws from, so a
 * part added to one can't be missing from the other (#2111). Its fake tf answers only `tf pane --json`.
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { claudeVersion, startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const COLS = 200;

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const state = {
  repo: 'thekevinscott/twilightfactory',
  main: { state: 'GO', label: 'tests due', tone: 'blue' },
  issues: [{ number: 7, title: 'One read', state: 'open', status: 'UNCLAIMED', pullRequests: [] }],
};

const agents = [{ name: 'nightly', cron: '0 3 * * *', next: '2026-12-10T03:00:00.000Z' }];

// `tf pane --json` prints the state, the settings and the scheduled agents in one answer; every other command fails.
const tfAnsweringPane = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-pane-read-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const body = `JSON.stringify({ state: { ...${JSON.stringify(state)}, builtAt: new Date().toISOString() }, settings: {}, agents: ${JSON.stringify(agents)} })`;
  writeFileSync(path.join(pkg, 'dist/cli.js'), `if (process.argv[2] === 'pane') { process.stdout.write(${body}); } else { process.exit(1); }\n`);
  return path.join(pkg, 'mod');
};

type Term = ReturnType<typeof startClaude>;

const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await proxyRequests();
  const env = { ...proxyEnv('pr-pane/recent', log), GH_TOKEN: 'gho_mod' };
  const term = startClaude(terminal, { mod: tfAnsweringPane(), env, cols: COLS, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  return term;
};

// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests due(?= +review)/;

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toBeHighlighted({ timeout });

// Whether the ring is on `text` now: one look, no wait.
const ringed = (term: Term, text: string | RegExp) =>
  ringOn(term, text, 100).then(
    () => true,
    () => false,
  );

// A key sent as the ring lands can be dropped, so it is pressed again until the ring reaches `to` (#3718).
const press = async (term: Term, key: string, to: string | RegExp) => {
  for (let tries = 0; tries < 3; tries += 1) {
    term.write(key);
    const moved = await ringOn(term, to, 5000).then(
      () => true,
      () => false,
    );
    if (moved) {
      return;
    }
  }
  await ringOn(term, to);
};

/** The status row and the issue list come from the state part of `tf pane --json` (#2111). */
test("The pane draws main and the issues from tf's /pane read", async ({ terminal }) => {
  const term = await start(terminal);
  await expectTerminal(term.getByText('tests due')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#7 One read')).toBeVisible({ timeout: 15_000 });
}, 60_000);

/** The robot popover lists the scheduled agents from the same read, not from `tf agents --json` (#2111). */
test("The robot popover lists the scheduled agents from tf's /pane read", async ({ terminal }) => {
  const term = await start(terminal);
  await expectTerminal(term.getByText('#7 One read')).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, '#7 One read');
  // Claude Code's own move for the Up can ring ⚙ at the row's end instead of the status (#3349); either way leads to 🤖.
  term.write('\x1b[A');
  await Promise.any([ringOn(term, STATUS), ringOn(term, '⚙')]);
  if (await ringed(term, STATUS)) {
    await press(term, '\x1b[C', /review(?= +release)/);
    await press(term, '\x1b[C', /release(?: due)?(?= +🤖)/);
    await press(term, '\x1b[C', '🤖');
  } else {
    await press(term, '\x1b[D', '🤖');
  }
  term.write('\r');
  await expectTerminal(term.getByText('Esc close')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/nightly +2026-12-10 03:00 UTC/)).toBeVisible({ timeout: 15_000 });
}, 60_000);
