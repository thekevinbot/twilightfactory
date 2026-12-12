/**
 * The issue list as a table: an issue column, a PR column and a header row, with the ring moving between cells (#980).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect, onTestFinished, vi } from 'vitest';
import { claudeSession, claudeVersion, clockTicks, startClaude } from '../../utils/claude-code.ts';
import { backToList, opens, rowText } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const COLS = 160;

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const rowOf = (term: Term, text: string) => term.getByText(text).cells[0]?.row;
const colOf = (term: Term, text: string) => term.getByText(text).cells[0]?.col;

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toBeHighlighted({ timeout });

const giveKeys = async (term: Term, first: RegExp) => {
  term.write('\x18');
  term.write('\t');
  await ringOn(term, first);
};

const FIRST = /#91 Open and in review/;
const PR_URL = 'https://github.com/thekevinscott/twilightfactory/pull/95';
const BODY = 'Last line of the body';
const RUN_MENU = 'trigger plain run';

// A tick of the mod's clock every 300 ms, logged as a start of tf's loop.
const clock = () => {
  const systemd = path.join(mkdtempSync(path.join(tmpdir(), 'tf-systemd-')), 'argv');
  return { systemd, env: { TF_SYSTEMD_LOG: systemd, TF_REFRESH_MS: '300' } };
};

// The ring staying put draws nothing new to wait on, so wait for three more ticks of the mod's clock past the last key.
const ticked = async (systemd: string) => {
  const seen = clockTicks(systemd);
  await vi.waitFor(
    () => {
      if (clockTicks(systemd) <= seen + 2) {
        throw new Error('the mod has not ticked yet');
      }
    },
    { timeout: 15_000 },
  );
};

// The claude-code/issue-table fixture: #91 with pull request #95, #90 with none, #89 with pull request #96. Only #91
// has its detail, so only its cells can show the ring by what Enter opens.
const startTable = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await proxyRequests();
  const { systemd, env } = clock();
  const term = startClaude(terminal, {
    mod,
    env: { ...proxyEnv('claude-code/issue-table', log), GH_TOKEN: 'gho_mod', ...env },
    cols: COLS,
    cwd: await gitRepo(),
  });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#89 Open with a pull request')).toBeVisible({ timeout: 15_000 });
  await giveKeys(term, FIRST);
  return { term, systemd };
};

const table = claudeSession(startTable);

// Back to the list with the ring on #91's issue cell, where startTable left it, so each test starts there. Up from an
// empty prompt takes the pane on #91 and from the list moves the ring, so g after it rings #91 either way.
const restore = async (term: Term) => {
  if (term.getByText('Esc back').cells.length > 0) {
    await backToList(term);
  }
  if (term.getByText(RUN_MENU).cells.length > 0) {
    term.write('\x1b');
    await expectTerminal(term.getByText(RUN_MENU)).notToBeVisible({ timeout: 5000 });
  }
  term.write('\x1b[A');
  term.write('g');
  await ringOn(term, FIRST, 5000);
};

const shared = () => {
  const { term } = table();
  onTestFinished(() => restore(term));
  return term;
};

// The pr-pane/epics fixture: epic #120 with sub-issues #121, #122 and #123, then plain issue #90.
const startEpics = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await proxyRequests();
  const { systemd, env } = clock();
  const term = startClaude(terminal, { mod, env: { ...proxyEnv('pr-pane/epics', log), GH_TOKEN: 'gho_epics', ...env }, cols: COLS, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#120 Nest the pane (1/3)')).toBeVisible({ timeout: 15_000 });
  await giveKeys(term, /#120 Nest the pane/);
  return { term, systemd };
};

/** The PR column lines up at the right edge, so an issue with a pull request reads apart from one without (#980). */
test('A row with an open pull request ends in its number at the right, and one without has none', async () => {
  const term = shared();
  // The pane's border closes each row.
  const marks = (row: number | undefined) =>
    rowText(term, row ?? -1)
      .replace(/│\s*$/, '')
      .trimEnd();
  expect(marks(rowOf(term, '#91 Open and in review'))).toMatch(/#91 Open and in review.* {10,}#95$/);
  expect(marks(rowOf(term, '#89 Open with a pull request'))).toMatch(/ {10,}#96$/);
  expect(marks(rowOf(term, '#90 Open since last week'))).not.toMatch(/#9[56]/);
}, 60_000);

/**
 * Each row has two targets, so Enter can open the issue or go straight to its PR tab (#980). Right then Enter opens the
 * PR tab; right, left then Enter opens the Issue tab, so left came back to the issue cell.
 */
test("Left and right move the ring between a row's issue and pull request cells, and Enter on the PR cell opens the PR tab", async () => {
  const term = shared();
  term.write('\x1b[C');
  term.write('\x1b[D');
  await opens(term, 91);
  await expectTerminal(term.getByText(BODY)).toBeVisible({ timeout: 15_000 });
  await backToList(term);
  term.write('g');
  await ringOn(term, FIRST);
  term.write('\x1b[C');
  term.write('\r');
  await expectTerminal(term.getByText(PR_URL)).toBeVisible({ timeout: 15_000 });
  expect(term.getByText(BODY).cells).toEqual([]);
}, 60_000);

/** From a PR cell, Up and Down jump to the next row that has a PR, so the ring never lands on an empty cell (#980). */
test('Up and down keep the column, and from a PR cell skip rows without one', async () => {
  const term = shared();
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\x1b[B');
  await ringOn(term, '#96');
  term.write('\x1b[A');
  await ringOn(term, '#95');
  term.write('\x1b[D');
  await ringOn(term, FIRST);
  term.write('\x1b[B');
  await ringOn(term, /#90 Open since last week/);
}, 60_000);

/**
 * The status row has no PR cell, so the ring must not get stuck in the PR column above the list (#980). Enter there
 * opens the status's run menu, where on a PR cell it would open a PR tab.
 */
test('Up past the top row rests on the status row, never on a PR cell', async () => {
  const term = shared();
  const { systemd } = table();
  term.write('\x1b[A');
  for (let i = 0; i < 3; i += 1) {
    term.write('\x1b[A');
  }
  await ticked(systemd);
  term.write('\r');
  await expectTerminal(term.getByText(RUN_MENU)).toBeVisible({ timeout: 15_000 });
}, 60_000);

/**
 * The disclosure cell shows state only; e does the expanding, so the ring skips it (#980). e acts only on the epic's own
 * cell, so its expanding shows left kept the ring there.
 */
test("An epic's row leads with its disclosure cell, which the ring never lands on, and e opens and closes the epic", async ({ terminal }) => {
  const { term } = await startEpics(terminal);
  expect(colOf(term, '▸')).toBeLessThan(colOf(term, '#120 Nest the pane') ?? 0);
  term.write('\x1b[D');
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  await expectTerminal(term.getByText('▾')).toBeVisible();
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).notToBeVisible();
  await expectTerminal(term.getByText('▸')).toBeVisible();
}, 60_000);

/**
 * The header labels the columns without being a stop for the ring, so the arrows still go from the first row to the
 * status row (#980). Enter after Up opens the status's run menu; on the header it would open nothing.
 */
test('A header row above the issue rows names the issue and PR columns, aligned to their cells, and the arrows skip it', async () => {
  const term = shared();
  const first = rowOf(term, '#91 Open and in review') ?? 0;
  const header = rowText(term, first - 1);
  const prEnd = (term.getBuffer()[first] ?? []).lastIndexOf('#') + '#95'.length - 1;
  // #90's row, as curtaincall's getByText counts 🏷️'s variation selector on #91's as a column of its own (#1011).
  expect(header.indexOf('Issue')).toBe(colOf(term, '#90 Open since last week'));
  expect(header.lastIndexOf('PR') + 'PR'.length - 1).toBe(prEnd);
  term.write('\x1b[C');
  await ringOn(term, '#95');
  term.write('\x1b[A');
  term.write('\r');
  await expectTerminal(term.getByText(RUN_MENU)).toBeVisible({ timeout: 15_000 });
}, 60_000);
