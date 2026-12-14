/**
 * A settings button at the status row's right end opens a popover of the checkout's .twilightfactory/state.json, over
 * the list as the status menu's is (#1004, #950). Kevin changes tf's settings there without editing the file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const LEFT = '\x1b[D';
const RIGHT = '\x1b[C';
const DOWN = '\x1b[B';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });

// Whether the ring is on `text` now: one look, no wait.
const ringed = (term: Term, text: string | RegExp) =>
  ringOn(term, text, 100).then(
    () => true,
    () => false,
  );

// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests running \(plain\)(?= +review)/;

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

const withSettings = async (settings?: Record<string, unknown>) => {
  const cwd = await gitRepo();
  if (settings) {
    mkdirSync(path.join(cwd, '.twilightfactory'));
    writeFileSync(path.join(cwd, '.twilightfactory/state.json'), JSON.stringify(settings));
  }
  return cwd;
};

// Up from the first issue to the status, then right past review and release to the settings button.
const openSettings = async (term: Term) => {
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  // Claude Code's own move for the Up can ring ⚙ itself instead of the status (#3349).
  term.write('\x1b[A');
  await Promise.any([ringOn(term, STATUS), ringOn(term, '⚙')]);
  if (await ringed(term, STATUS)) {
    await press(term, RIGHT, /review(?= +release)/);
    await press(term, RIGHT, /release(?: due)?(?= +🤖)/);
    await press(term, RIGHT, '🤖');
    await press(term, RIGHT, '⚙');
  }
  term.write('\r');
  await expectTerminal(term.getByText('Esc close')).toBeVisible({ timeout: 15_000 });
};

const rowOf = (term: Term, text: string) => term.getByText(text).cells[0]?.row;

const start = (terminal: Parameters<typeof startClaude>[0], cwd: string, log: string) =>
  startClaude(terminal, cwd, mod, { ...wiremockEnv('claude-code/issue-row-robot-long', log, 'gho_mod') }, { cols: 160 });

const unset = async (terminal: TerminalFactory) => {
  const { log } = await wiremockRequests();
  const cwd = await withSettings();
  const term = start(terminal, cwd, log);
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  return { term, cwd };
};

// From ⚙ with the popover closed: Down rings the first issue, and Escape there gives the prompt the keys back.
const backToPrompt = async (term: Term) => {
  await ringOn(term, '⚙');
  await press(term, DOWN, /#91 /);
  term.write('\x1b');
  await expectTerminal(term.getByText(/#91 /)).toHaveStyle({ reverse: false }, { timeout: 15_000 });
};

const closeSettings = async (term: Term) => {
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  await backToPrompt(term);
};

/** The scheduled agents' robot button arrived later and sits between release and ⚙ (#1239), so ⚙ stays last. */
test('The status row ends in a settings button, right of release and the robot button (#1239)', async ({ terminal }) => {
  const { term } = await unset(terminal);
  await expectTerminal(term.getByText(/tests running \(plain\) +review +release +🤖 +⚙/)).toBeVisible({ timeout: 15_000 });
}, 60_000);

/** The popover draws over the list, so #90 stays on its row, and Esc hands the ring back to ⚙. */
test('Enter on the settings button opens a popover of each setting over the list, and Esc in it closes it and rings ⚙', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = start(terminal, await withSettings({ theme: 'light' }), log);
  await expectTerminal(term.getByText('#90 Open since last week')).toBeVisible({ timeout: 15_000 });
  const before = rowOf(term, '#90 Open since last week');
  await openSettings(term);
  await expectTerminal(term.getByText('theme')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('light')).toBeVisible();
  expect(rowOf(term, '#90 Open since last week')).toBe(before);
  await ringOn(term, 'theme');
  term.write('\x1b');
  await expectTerminal(term.getByText('Esc close')).notToBeVisible({ timeout: 15_000 });
  await ringOn(term, '⚙');
}, 60_000);

/** auto-pickup is listed before it is ever set, as a toggle Enter flips (#1084). Flipping it writes the file the loop reads. */
test('With no settings yet, the settings popover shows auto-pickup off, and Enter on it turns it on in state.json', async ({ terminal }) => {
  const { term, cwd } = await unset(terminal);
  await openSettings(term);
  await expectTerminal(term.getByText(/auto-pickup +◯━ off/)).toBeVisible({ timeout: 15_000 });
  await ringOn(term, /(?<=━ )off/);
  term.write('\r');
  await expect
    .poll(() => JSON.parse(readFileSync(path.join(cwd, '.twilightfactory/state.json'), 'utf8')), { timeout: 15_000 })
    .toEqual({ 'auto-pickup': true });
  await expectTerminal(term.getByText(/auto-pickup +━● on/)).toBeVisible({ timeout: 15_000 });
  await ringOn(term, /(?<=● )on/);
  // Claude Code drops input on a view for 300 ms after it mounts it (its mountSettleMs), which shows on no screen.
  for (
    let tries = 0;
    tries < 5 &&
    !(await expectTerminal(term.getByText(/auto-pickup +◯━ off/))
      .toBeVisible({ timeout: 700 })
      .then(
        () => true,
        () => false,
      ));
    tries += 1
  ) {
    if (term.getByText(/auto-pickup +━● on/).cells.length > 0) {
      term.write('\r');
    }
  }
  await expectTerminal(term.getByText(/auto-pickup +◯━ off/)).toBeVisible({ timeout: 15_000 });
  await closeSettings(term);
}, 60_000);

// #1452: what the popover draws between its borders on the row with the given text.
const popoverRow = (term: Term, row: number, text: string) => new RegExp(`│(?<inner>[^│]*${text}[^│]*)│`, 'u').exec(rowText(term, row))?.groups?.inner;

/**
 * The toggle row fills the popover, so the long issue title beneath does not show through, and its value is a toggle at
 * the right edge (#1452).
 */
test('The settings popover draws auto-pickup as a toggle at the right edge, over the row beneath', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = start(terminal, await withSettings({ 'auto-pickup': true }), log);
  await openSettings(term);
  await expectTerminal(term.getByText('auto-pickup')).toBeVisible({ timeout: 15_000 });
  const row = rowOf(term, 'auto-pickup');
  await vi.waitFor(() => expect(popoverRow(term, row ?? -1, 'auto-pickup')).toMatch(/^auto-pickup +━● on$/), { timeout: 15_000 });
}, 60_000);

/** Left and right move the input's cursor: "drak" is fixed to "dark" in place. Enter saves the edited value. */
test('A value edited in the settings popover is written to state.json', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await withSettings({ theme: 'light' });
  const term = start(terminal, cwd, log);
  await openSettings(term);
  await expectTerminal(term.getByText('light')).toBeVisible({ timeout: 15_000 });
  // Each edit waits for the field to draw it: the value, or its cursor, one highlighted cell.
  term.write('\x7f'.repeat('light'.length));
  await expectTerminal(term.getByText('light')).notToBeVisible({ timeout: 15_000 });
  term.write('drak');
  await expectTerminal(term.getByText('drak')).toBeVisible({ timeout: 15_000 });
  term.write(LEFT);
  await ringOn(term, /(?<=dra)k/);
  term.write(LEFT);
  await ringOn(term, /(?<=dr)a/);
  term.write('\x7f');
  await expectTerminal(term.getByText('dak')).toBeVisible({ timeout: 15_000 });
  term.write(RIGHT);
  await ringOn(term, /(?<=da)k/);
  term.write('r');
  await expectTerminal(term.getByText('dark')).toBeVisible({ timeout: 15_000 });
  term.write('\r');
  await expect.poll(() => JSON.parse(readFileSync(path.join(cwd, '.twilightfactory/state.json'), 'utf8')), { timeout: 15_000 }).toEqual({ theme: 'dark' });
}, 60_000);
