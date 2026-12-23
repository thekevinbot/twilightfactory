/**
 * A GitHub rate limit pause shows on the status row (#594).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const REPO = 'api.github.com/repos/thekevinscott/twilightfactory';
const LIMITED = [
  `${REPO}/actions/workflows/tests.yml/runs`,
  `${REPO}/actions/workflows/tests.yml`,
  `${REPO}/issues`,
  `${REPO}/pulls`,
  `${REPO}/commits/HEAD`,
  'api.github.com/graphql',
];

// Every endpoint tf reads answers GitHub's primary rate limit.
const rateLimited = (reset: number) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-mod-rate-limit-'));
  for (const endpoint of LIMITED) {
    const base = path.join(dir, endpoint);
    mkdirSync(path.dirname(base), { recursive: true });
    writeFileSync(`${base}.403.json`, JSON.stringify({ message: 'API rate limit exceeded for user ID 248217931.' }));
    writeFileSync(
      `${base}.403.headers.json`,
      JSON.stringify({ 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }),
    );
  }
  return dir;
};

const start = async (terminal: Parameters<typeof startClaude>[0], fixture: string, given?: string) => {
  const cwd = given ?? (await gitRepo());
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv(fixture, log, 'gho_mod'), TZ: 'UTC' };
  const term = startClaude(terminal, cwd, mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  return term;
};

/**
 * Every endpoint tf reads answers with the primary rate limit. The row shows the pause and the reset time, so Kevin knows
 * when tf resumes.
 */
test("It shows tf's pause on a GitHub rate limit in the status row", async ({ terminal }) => {
  const reset = Math.ceil(Date.now() / 1000) + 3600;
  const hhmm = new Date(reset * 1000).toISOString().slice(11, 16);
  const term = await start(terminal, rateLimited(reset));
  await expectTerminal(term.getByText(`⏸ GitHub rate limit · resets ${hhmm}`)).toBeVisible({ timeout: 15_000 });
});
