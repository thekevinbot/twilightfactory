/** How epics and their sub-issues show and move in the pane's issue list (#570). */
import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect, onTestFinished } from 'vitest';
import { claudeSession, claudeVersion, loopJournal, startClaude } from '../../utils/claude-code.ts';
import { backToList, opens } from '../../utils/pane.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';
import { cli } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

// The pr-pane/epics fixture: epic #120 with sub-issues #121 and #122 (open) and #123 (closed), then plain issue #90.
const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log } = await proxyRequests();
  const env = { ...proxyEnv('pr-pane/epics', log), GH_TOKEN: 'gho_epics' };
  const term = startClaude(terminal, { mod, env, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane \(1\/3\)/)).toBeVisible({ timeout: 15_000 });
  return term;
};

const session = claudeSession(start);

// The epic collapsed and the keys back at the prompt, as start left them, so each test starts there. Up from an empty
// prompt takes the pane on #120 and from the list moves the ring, so g after it rings #120 either way.
const restore = async (term: Term) => {
  if (term.getByText('Esc back').cells.length > 0) {
    await backToList(term);
  }
  term.write('\x1b[A');
  term.write('g');
  if (term.getByText('#121 First child task').cells.length > 0) {
    await expectTerminal(term.getByText('e collapse')).toBeVisible({ timeout: 5000 });
    term.write('e');
    await expectTerminal(term.getByText('#121 First child task')).notToBeVisible({ timeout: 5000 });
  }
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 5000 });
  term.write('\x1b');
};

// ctrl+x tab gives the pane the keys, on its first row: the epic, where the bar offers e.
const onEpic = async () => {
  const term = session();
  onTestFinished(() => restore(term));
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  return term;
};

// e on the epic's row expands it, and the ring stays on the epic (#1030).
const expanded = async () => {
  const term = await onEpic();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
  return term;
};

/** A collapsed epic keeps a long list short; its sub-issues show only when asked for (#570). */
test('An epic in the pane starts collapsed, with its sub-issues hidden', async () => {
  const term = session();
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible();
  await expectTerminal(term.getByText('#121')).notToBeVisible();
  await expectTerminal(term.getByText('#123')).notToBeVisible();
});

/**
 * Sub-issues sit indented right under their epic, so the nesting reads at a glance. Closed ones stay hidden under the
 * toggle row (#1834).
 */
test("e on an epic's row expands it to show its sub-issues indented under it", async () => {
  const term = await expanded();
  await expectTerminal(term.getByText(/▾ .*#120 Nest the pane/)).toBeVisible();
  await expectTerminal(term.getByText('#122 Second child task')).toBeVisible();
  // Closed sub-issues stay hidden under the row that toggles them (#1834).
  await expectTerminal(term.getByText('#123')).notToBeVisible();
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible();
  const [epic] = term.getByText('#120').cells;
  const [child] = term.getByText('#121').cells;
  expect(child?.col).toBeGreaterThan(epic?.col ?? Number.POSITIVE_INFINITY);
  expect(child?.row).toBe((epic?.row ?? -3) + 2);
  // The bar offers e only on an epic's row: the ring stayed on #120.
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
});

/**
 * Collapsing keeps the ring on the epic, so the next key acts where Kevin is looking (#1030). The bar still offering e
 * shows it: only an epic's row does.
 */
test("e on an expanded epic's row collapses it", async () => {
  const term = await expanded();
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121')).notToBeVisible();
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane/)).toBeVisible();
  await expectTerminal(term.getByText('e expand')).toBeVisible();
});

/**
 * A sub-issue has no disclosure cell, and left no longer closes its epic (#980). Enter then opens #121, which the ring
 * reaches by Up only from #122 with the epic open. The bar goes on the toggle row and comes back on #121's.
 */
test('Left on a sub-issue in the pane keeps the ring on it and the epic open', async () => {
  const term = await expanded();
  await expectTerminal(term.getByText('e collapse')).toBeVisible();
  term.write('\x1b[B');
  await expectTerminal(term.getByText('x close')).notToBeVisible();
  term.write('\x1b[B');
  await expectTerminal(term.getByText('x close')).toBeVisible();
  term.write('\x1b[B');
  term.write('\x1b[D');
  // Up reaches #121 only from #122 with the epic open, so it shows Left moved nothing.
  term.write('\x1b[A');
  await opens(term, 121);
  await backToList(term);
  await expectTerminal(term.getByText('#122 Second child task')).toBeVisible();
});

/**
 * A newer issue joins the list above the ring, and the loop's journal says GitHub changed (#749). Claude Code keeps
 * the ring at its index, but it stays on #90 (#718), and the row above it is still the epic (#693). The journal says
 * so only once the loop has read the newer list, as tf's own loop does: the mod's read answers from what the loop
 * holds (#1391, #1667). The ring comes back once the redraw lands, however late (#2026).
 */
test('The ring stays on its row when a newer issue joins the list above it', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const journal = loopJournal();
  const cwd = await gitRepo();
  const runtime = mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));
  const env = { ...proxyEnv('pr-pane/epics', log), GH_TOKEN: 'gho_epics', TF_JOURNAL: journal.file, XDG_RUNTIME_DIR: runtime };
  const term = startClaude(terminal, { mod, env, cols: 160, cwd, loopWatch: '300' });
  const loopIssues = () =>
    promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env: { ...process.env, XDG_RUNTIME_DIR: runtime }, encoding: 'utf8' }).then(
      ({ stdout }) => (JSON.parse(stdout).issues as { number: number }[]).map(({ number }) => number),
      () => [],
    );
  await expectTerminal(term.getByText(/▸ .*#120 Nest the pane \(1\/3\)/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('e expand')).toBeVisible({ timeout: 15_000 });
  // The bar offers e only on the epic, so it goes once the ring moves down to #90.
  term.write('\x1b[B');
  await expectTerminal(term.getByText('e expand')).notToBeVisible();
  proxyEnv('pr-pane/epics-newer', log);
  await expect.poll(loopIssues, { timeout: 15_000 }).toContain(130);
  journal.write('changed: issues');
  await expectTerminal(term.getByText('#130 A newer issue')).toBeVisible({ timeout: 15_000 });
  // The ring comes back on #90 once the redraw lands, however late (#2026). Up then reaches the epic, the one row that
  // offers e, only from #90: a ring kept at its index would sit on #120 and go up to #130.
  await expectTerminal(term.getByText('#90 A plain issue')).toBeHighlighted({ timeout: 15_000 });
  term.write('\x1b[A');
  await expectTerminal(term.getByText('e expand')).toBeVisible();
  term.write('e');
  await expectTerminal(term.getByText('#121 First child task')).toBeVisible();
}, 60_000);
