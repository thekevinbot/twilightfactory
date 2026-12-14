/**
 * The rest of the pane is drawn from tf's API too: stale age and read-only come as named warnings, an issue row's
 * glyph follows its named status, and the robot popover lists the agents `tf pane --json` gives (#2111). Nothing on the
 * pane is the mod's own (#1281).
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { screenText } from '../../utils/pane.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const STALE_MS = 10 * 60_000;

const response = {
  repo: 'thekevinscott/twilightfactory',
  main: { state: 'GO', label: 'tests due', tone: 'blue' },
  warnings: [
    { kind: 'stale', ms: STALE_MS, text: 'stale: 10m old' },
    { kind: 'behind', commits: 2, text: 'main is 2 commits behind origin/main' },
  ],
  // The status says tests failed; the old icon says merging, so a row drawn from the icon shows 🚀.
  issues: [{ number: 7, title: 'Legible pane', state: 'open', status: 'TESTS_FAILED', icon: '🚀', pullRequests: [] }],
};

const READ_ONLY = { kind: 'read-only', text: 'read-only: another session is active' };

const agents = [{ name: 'qa', cron: '0 3 * * *', next: '2026-12-08T03:00:00.000Z' }];

// Each agent's row in the robot popover: its name and next fire, in UTC.
const agentRows = agents.map(({ name, next }) => new RegExp(`${name} +${next.slice(0, 10)} ${next.slice(11, 16)} UTC`));

// `tf pane --json` prints the response, built ten minutes ago, and the scheduled agents, with the read-only warning when
// the mod names its session; `tf active` says another session writes, so a mod that works read-only out itself shows it unasked.
const tfAnswering = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-legible-pane-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const pane = `const body = ${JSON.stringify(response)};
const named = process.argv.includes('--session');
const state = { ...body, warnings: [...(named ? [${JSON.stringify(READ_ONLY)}] : []), ...body.warnings], builtAt: new Date(Date.now() - ${STALE_MS}).toISOString() };
process.stdout.write(JSON.stringify({ state, settings: {}, agents: ${JSON.stringify(agents)} }));`;
  const cli = [
    'const [command] = process.argv.slice(2);',
    `if (command === 'pane') { ${pane} }`,
    `else if (command === 'active') { process.stdout.write(JSON.stringify({ session: '1' })); }`,
    'else { process.exit(1); }',
  ].join('\n');
  writeFileSync(path.join(pkg, 'dist/cli.js'), `${cli}\n`);
  return path.join(pkg, 'mod');
};

type Term = ReturnType<typeof startClaude>;

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });
const ringed = (term: Term, text: string | RegExp) =>
  ringOn(term, text, 100).then(
    () => true,
    () => false,
  );

const ISSUE = '#7 Legible pane';
const ROBOT = /🤖(?= +⚙)/;
const SETTINGS = '⚙';
// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS_ROW = [/tests due(?=.* {2}review +release)/, /review(?= +release)/, /release(?: due)?(?= +🤖)/, ROBOT];

const session = async (terminal: TerminalFactory) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), tfAnswering(), env, { cols: 200 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#7 Legible pane')).toBeVisible({ timeout: 15_000 });
  return term;
};

// The whole text of the row a match sits on.
const rowOf = (term: Term, text: string | RegExp) => rowText(term, term.getByText(text).cells[0]?.row ?? 0);

const statusText = (term: Term) => {
  const row = rowOf(term, 'tests due');
  return row
    .slice(row.indexOf('◯') + 1)
    .replace(/\s+review\b.*$/, '')
    .trim();
};

/**
 * The mod adds no warnings of its own, such as a stale age it works out itself, so an agent reading the API sees what
 * Kevin sees (#1281).
 */
test("The status row's stale age and read-only come from the API's warnings, and nothing else", async ({ terminal }) => {
  const term = await session(terminal);
  const warnings = [READ_ONLY, ...response.warnings];
  const expected = [response.main.label, ...warnings.map(({ text }) => `⚠ ${text}`)].join(' · ');
  await expect.poll(() => statusText(term), { timeout: 15_000 }).toBe(expected);
}, 60_000);

/**
 * The fixture's status says tests failed while its old icon says merging, so a row drawn from the icon would show the
 * wrong state (#1281).
 */
test("An issue row's glyph follows the API's named status, not its icon", async ({ terminal }) => {
  const term = await session(terminal);
  const row = rowOf(term, '#7 Legible pane');
  expect(row).toContain('❌');
  expect(row).not.toContain('🚀');
}, 60_000);

/**
 * Scheduled agents and their next fire times come from tf's API, not from the mod reading their crons itself (#1281).
 */
test.skip("The robot popover lists each agent's name and next fire as `tf pane --json` gives them", async ({ terminal }) => {
  const term = await session(terminal);
  // ctrl+x tab rings a cell, the issue's or one on the status row, and Up from the issue rings one on the status row.
  // Right walks the row to the robot, and Left comes back to it from ⚙ at the row's end. Only its popover lists the agents.
  const onStatusRow = () => Promise.any([...STATUS_ROW, SETTINGS].map(cell => ringOn(term, cell)));
  term.write('\x18');
  term.write('\t');
  await Promise.any([ringOn(term, ISSUE), onStatusRow()]);
  if (await ringed(term, ISSUE)) {
    term.write('\x1b[A');
    await onStatusRow();
  }
  for (const [at, cell] of STATUS_ROW.entries()) {
    const next = STATUS_ROW[at + 1];
    if (next && (await ringed(term, cell))) {
      term.write('\x1b[C');
      await ringOn(term, next);
    }
  }
  if (await ringed(term, SETTINGS)) {
    term.write('\x1b[D');
  }
  await ringOn(term, ROBOT);
  term.write('\r');
  await expectTerminal(term.getByText('Esc close')).toBeVisible({ timeout: 15_000 });
  for (const listed of agentRows) {
    await expectTerminal(term.getByText(listed)).toBeVisible({ timeout: 15_000 });
  }
  // Esc closes the popover onto the robot button, so Enter opens it again; Esc twice more hands the keys to the prompt.
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  term.write('\r');
  await expectTerminal(term.getByText(agentRows[0] as RegExp)).toBeVisible({ timeout: 15_000 });
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  term.write('\x1b');
  await expectTerminal(term.getByText(ROBOT)).toHaveStyle({ reverse: false }, { timeout: 15_000 });
  term.write('hello');
  await expectTerminal(term.getByText('❯ hello')).toBeVisible({ timeout: 15_000 });
}, 60_000);
