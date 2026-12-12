/**
 * While tests run on main, the status row shows how far the run has got and what has failed so far (#1027).
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { screenText } from '../../utils/pane.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

// Claude Code's dark theme, drawn in truecolor.
const ERROR = 'ff6b80';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// tf's mod next to a build whose `tf pane --json` prints the snapshot as its state, and whose other commands fail.
const tfWith = (snapshot: object) => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-progress-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(
    path.join(pkg, 'dist/cli.js'),
    `if (process.argv[2] === 'pane') { process.stdout.write(${JSON.stringify(JSON.stringify({ state: snapshot }))}); } else { process.exit(1); }\n`,
  );
  return path.join(pkg, 'mod');
};

const running = (failed: string[]) => ({
  repo: 'thekevinscott/twilightfactory',
  main: { state: 'STOP', running: 'plain', progress: { done: 412, total: 840, failed } },
  issues: [],
});

const start = async (terminal: Parameters<typeof startClaude>[0], snapshot: object) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod'), COLORTERM: 'truecolor' };
  const term = startClaude(terminal, await gitRepo(), tfWith(snapshot), env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('tests running (plain)')).toBeVisible({ timeout: 15_000 });
  return term;
};

// The whole text of the row a match sits on.
const rowOf = (term: ReturnType<typeof startClaude>, text: string | RegExp) => {
  const [cell] = term.getByText(text).cells;
  return rowText(term, cell?.row ?? 0);
};

/** A run 412 of 840 in with no failures shows a bar and the count, and no failed text. */
test("While tests run on main, the status row shows the run's progress as a bar and done/total (#1027)", async ({ terminal }) => {
  const term = await start(terminal, running([]));
  await expectTerminal(term.getByText(/tests running \(plain\) ▰+▱+ 412\/840/)).toBeVisible({ timeout: 15_000 });
  expect(rowOf(term, 'tests running (plain)')).not.toMatch(/failed/);
});

/** A long first failure name is cut so the release button still fits on the row. The count uses Claude Code's error colour. */
test('Once a test has failed, the status row adds the failed count in the error color and the first failed name, cut to fit (#1027)', async ({ terminal }) => {
  const long = `It ${'keeps a very long name '.repeat(10)}end`;
  const term = await start(terminal, running([long, 'It shows help']));
  await expectTerminal(term.getByText(/412\/840 · 2 failed It keeps a very long name/)).toBeVisible({ timeout: 15_000 });
  const row = rowOf(term, '2 failed');
  expect(row).toMatch(/release/);
  expect(row).not.toMatch(/end/);
  await expectTerminal(term.getByText('2 failed')).toHaveFgColor(ERROR);
});
