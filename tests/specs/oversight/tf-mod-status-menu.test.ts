/**
 * The status row's menu, which starts a tests run on main from the pane (#588).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect, vi } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { loopUnit, modTicks } from '../../utils/systemd.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const ROW_91 = '#91 Open and in review';
// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests running \(plain\)(?= +review)/;
const SETTINGS_BUTTON = '⚙';

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });
const ringOff = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: false }, { timeout });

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

const isDispatch = ({ method, url }: { method: string; url: string }) => method === 'POST' && url.endsWith('/actions/workflows/tests.yml/dispatches');

// A tick of the mod's clock every 300 ms. Two more ticks: the mod has moved on past the last key, so a move it would
// make for that key has drawn.
const REFRESH = { TF_REFRESH_MS: '300' };
const ticked = () => modTicks(loopUnit('thekevinscott/twilightfactory'), 2);

// ctrl+x tab rings the first issue; one Up rings the status, and Enter on that opens its menu. On a loaded runner Claude
// Code's own move for the Up can ring ⚙ instead, where Up stays put; Left walks back to the status (#3349, #3369).
const openMenu = async (term: Term) => {
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, ROW_91);
  term.write('\x1b[A');
  await Promise.any([ringOn(term, STATUS), ringOn(term, SETTINGS_BUTTON)]);
  if (!(await ringed(term, STATUS))) {
    for (const to of ['🤖', /release(?: due)?(?= +🤖)/, /review(?= +release)/, STATUS]) {
      await press(term, '\x1b[D', to);
    }
  }
  term.write('\r');
  await expectTerminal(term.getByText('trigger plain run')).toBeVisible();
};

// The menu sits under the status row and its buttons.
const pickInMenu = async (term: Term, items: string[]) => {
  for (const item of items) {
    if (!(await ringed(term, item))) {
      await press(term, '\x1b[B', item);
    }
  }
  term.write('\r');
};

// The dispatch test starts its own session: its chat line says "plain run", which the Esc test checks is gone.
const session = async (terminal: TerminalFactory) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod'), ...REFRESH }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  return { term, log };
};

// From the status with the menu closed: Down rings the first issue, and Escape there gives the prompt the keys back.
const backToPrompt = async (term: Term) => {
  await ringOn(term, STATUS);
  await press(term, '\x1b[B', ROW_91);
  term.write('\x1b');
  await ringOff(term, ROW_91);
};

/** Picking trigger plain run posts a `tests.yml` dispatch on main with kind plain, and the chat confirms it. */
test('The status row opens a menu, and picking a run dispatches tests.yml on main', async ({ terminal }) => {
  const { log, next } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod') }, { cols: 160 });
  await openMenu(term);
  await pickInMenu(term, ['trigger plain run']);
  const dispatch = await next(isDispatch);
  expect(JSON.parse(dispatch.body)).toEqual({ ref: 'main', inputs: { kind: 'plain' } });
  await expectTerminal(term.getByText('tf: started a plain run on main')).toBeVisible({ timeout: 15_000 });
});

/** The measured run kind was dropped, so the menu must not offer it (#957). */
test('The status row menu offers no measured run', async ({ terminal }) => {
  const { term } = await session(terminal);
  await openMenu(term);
  await ticked();
  await expectTerminal(term.getByText('measured run')).notToBeVisible();
  term.write('\x1b');
  await expectTerminal(term.getByText('plain run')).notToBeVisible();
  await backToPrompt(term);
});

/** Esc is a safe way out: nothing is dispatched, and the ring goes back to the status where it started (#952). */
test('Esc closes the status row menu without a dispatch, and the ring goes back to the status', async ({ terminal }) => {
  const { term, log } = await session(terminal);
  const seen = requestLog(log).length;
  await openMenu(term);
  term.write('\x1b');
  await expectTerminal(term.getByText('plain run')).notToBeVisible();
  await ringOn(term, STATUS);
  await ticked();
  expect(requestLog(log).slice(seen).filter(isDispatch)).toEqual([]);
  await backToPrompt(term);
});

/**
 * Enter typed right behind the Up that rings the status opens its menu (#2782). Two writes, not one: Claude Code reads
 * Up and Enter sent in one write as neither key. This passes without #2782's change too: the flake it chased was the
 * gear taking the Enter on a loaded runner, which the next test pins (#2850).
 */
test('Enter right after the Up that rings the status opens its menu', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod') }, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, ROW_91);
  term.write('\x1b[A');
  term.write('\r');
  await expectTerminal(term.getByText('trigger plain run')).toBeVisible();
});

const SETTINGS = 'auto-pickup';

// Up then Enter 1 ms behind it, until either opened the menu or the settings. Claude Code reads keys that reach it in one
// read as neither key, so a pair that left the ring on #91 is typed again. A pair that moved it is not: on a loaded
// runner the menu can take seconds to draw, and a second Enter would close it again (#3280).
const upThenEnter = async (term: Term) => {
  const opened = () => term.getByText('trigger plain run').cells.length > 0 || term.getByText(SETTINGS).cells.length > 0;
  const read = async () => opened() || !(await ringed(term, ROW_91));
  for (let tries = 0; tries < 4 && !(await read()); tries += 1) {
    term.write('\x1b[A');
    term.write('\r');
    await vi
      .waitFor(
        async () => {
          if (!(await read())) {
            throw new Error('not yet');
          }
        },
        { timeout: 10_000 },
      )
      .catch(() => undefined);
  }
};

/**
 * Enter typed a few ms behind the Up that rings the status opens its menu on a loaded runner. Keys that reach Claude
 * Code at once raise no hook in the mod, so Claude Code moved the ring itself, from #91 back onto ⚙ at the end of the
 * status row, and the Enter opened the settings instead (#2782, #2855).
 */
test('Enter right after the Up that rings the status opens its menu on a loaded runner', async ({ terminal }) => {
  throw new Error('No loaded runner: the test needs a reliable way to make the mod answer a key late.');
  // biome-ignore lint/correctness/noUnreachable: the test fails until it can load the runner.
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, wiremockEnv('pr-pane/status-menu', log, 'gho_mod'), { cols: 160, rows: 40 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 30_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, ROW_91);
  await upThenEnter(term);
  await expectTerminal(term.getByText('trigger plain run')).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(SETTINGS)).notToBeVisible();
}, 120_000);

/**
 * Up from the first issue rings the status on a loaded runner, never the settings button at the status row's end.
 * There the mod's Up can answer after Claude Code has passed the key on and rung ⚙ itself, and the mod then took that
 * ring for the person's own move (#3349, #3428).
 */
test('Up from the first issue rings the status, not the settings button, on a loaded runner', async ({ terminal }) => {
  throw new Error('No loaded runner: the test needs a reliable way to make the mod answer a key late.');
  // biome-ignore lint/correctness/noUnreachable: the test fails until it can load the runner.
  const { log } = await wiremockRequests();
  const term = startClaude(terminal, await gitRepo(), mod, { ...wiremockEnv('pr-pane/status-menu', log, 'gho_mod'), ...REFRESH }, { cols: 160, rows: 40 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 30_000 });
  for (let round = 0; round < 5; round += 1) {
    term.write('\x18');
    term.write('\t');
    await ringOn(term, ROW_91);
    term.write('\x1b[A');
    await ringOff(term, ROW_91);
    await ticked();
    await ringOff(term, SETTINGS_BUTTON, 100);
    await ringOn(term, STATUS, 100);
    term.write('\x1b[B');
    await ringOn(term, ROW_91);
    term.write('\x1b');
    await ringOff(term, ROW_91);
  }
}, 180_000);
