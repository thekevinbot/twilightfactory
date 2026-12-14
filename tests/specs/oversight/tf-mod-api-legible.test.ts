/** The pane draws what tf's API says, in named fields an agent reads without the pane (#1275). */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { screenText } from '../../utils/pane.ts';
import { gitRepo } from '../../utils/repos.ts';

const rowText = (term: Parameters<typeof screenText>[0], row: number) => screenText(term).split('\n')[row] ?? '';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const response = {
  repo: 'thekevinscott/twilightfactory',
  main: { state: 'GO', label: 'tests due', tone: 'blue' },
  warnings: [
    { kind: 'behind', commits: 2, text: 'main is 2 commits behind origin/main' },
    { kind: 'config', text: '.twilightfactory.toml: unknown key colour' },
  ],
  issues: [{ number: 7, title: 'Legible pane', state: 'open', status: 'UNCLAIMED', pullRequests: [] }],
};

// `tf pane --json` prints the response as its state, built just now; every other command fails.
const tfAnswering = () => {
  const pkg = mkdtempSync(path.join(tmpdir(), 'tf-legible-'));
  cpSync(mod, path.join(pkg, 'mod'), { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  const body = `JSON.stringify({ state: { ...${JSON.stringify(response)}, builtAt: new Date().toISOString() } })`;
  writeFileSync(path.join(pkg, 'dist/cli.js'), `if (process.argv[2] === 'pane') { process.stdout.write(${body}); } else { process.exit(1); }\n`);
  return path.join(pkg, 'mod');
};

// The whole text of the row a match sits on.
const rowOf = (term: ReturnType<typeof startClaude>, text: string) => rowText(term, term.getByText(text).cells[0]?.row ?? 0);

/**
 * The status row's text is the state's label and each warning's text and nothing else, so an item the mod works out on
 * its own fails here (#1275).
 */
test("The status row's text is the API's state label and warnings, and nothing else", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/recent', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), tfAnswering(), env, { cols: 200 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#7 Legible pane')).toBeVisible({ timeout: 15_000 });

  const row = rowOf(term, 'tests due');
  const text = row
    .slice(row.indexOf('◯') + 1)
    .replace(/\s+review\b.*$/, '')
    .trim();
  expect(text).toBe([response.main.label, ...response.warnings.map(({ text: warning }) => `⚠ ${warning}`)].join(' · '));
  expect(row).toContain('🔵');
});
