/** The `tf` command runs at all. If these fail, nothing else in tf works. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';

const cli = path.resolve(import.meta.dirname, '../../../packages/twilight-factory/dist/cli.js');
const { version } = JSON.parse(readFileSync(path.resolve(cli, '../../package.json'), 'utf8'));
const tf = (...args: string[]) => execFileSync('node', [cli, ...args], { encoding: 'utf8' }).trim();

/** `tf --version` prints the version from tf's own package.json. */
test('It shows its version', () => {
  expect(tf('--version')).toBe(version);
});

/** `tf --help` prints its usage. */
test('It shows help', () => {
  expect(tf('--help')).toContain('Usage: tf');
});

/** `tf` in a git repository opens Claude Code. */
test('It opens Claude Code in a git repository', async ({ terminal }) => {
  const repo = mkdtempSync(path.join(tmpdir(), 'tf-basic-'));
  execFileSync('git', ['init', '-q', repo]);
  const term = terminal(`env -C ${repo} node ${cli}`);
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
});
