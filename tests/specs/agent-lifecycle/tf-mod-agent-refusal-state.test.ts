/**
 * Where the reason for a refused agent start goes: tf state --json, not the pane (#1293).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';
import { opens } from '../../utils/pane.ts';
import { cli } from '../../utils/tf.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

/**
 * A refused start kept its reason only in Claude Code's debug log. `tf state --json` now carries the last
 * refusal's kind and text on the issue, while the pane still draws only a fixed label (#1293, #835).
 */
test("A refused agent start's reason is in tf state --json and not in the pane", async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const cwd = await gitRepo();
  mkdirSync(path.join(cwd, '.claude'));
  const deny = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no agents here' } };
  const hooks = { PreToolUse: [{ matcher: 'Agent', hooks: [{ type: 'command', command: `echo '${JSON.stringify(deny)}'` }] }] };
  writeFileSync(path.join(cwd, '.claude/settings.json'), JSON.stringify({ permissions: { defaultMode: 'default', allow: ['Agent', 'Bash(node:*)'] }, hooks }));
  const runtime = mkdtempSync(path.join(tmpdir(), 'tf-runtime-'));
  const env = { ...wiremockEnv('tf-mod/issue-agent-done', log, 'gho_mod'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', XDG_RUNTIME_DIR: runtime };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('a start an agent')).toBeVisible({ timeout: 15_000 });
  await opens(term, 91);
  await expectTerminal(term.getByText('start agent')).toBeVisible({ timeout: 15_000 });
  term.write('a');
  await expectTerminal(term.getByText(/tf: (?:no )?agent on #91/)).toBeVisible({ timeout: 15_000 });
  const refusal = async () => {
    const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
    return JSON.parse(stdout).issues.find(({ number }: { number: number }) => number === 91)?.refusal;
  };
  await expect.poll(refusal, { timeout: 15_000 }).toMatchObject({ kind: expect.any(String), text: expect.stringContaining('no agents here') });
  await expectTerminal(term.getByText('no agents here')).notToBeVisible();
}, 60_000);
