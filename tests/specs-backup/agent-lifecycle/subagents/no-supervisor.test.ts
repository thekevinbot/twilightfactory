/**
 * Agents' questions don't reach the chat: tf's agents get no contact_supervisor tool and no intercom instructions (#512). Each spec reads the first request an agent sends to the fake model.
 */
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startIssueAgent } from '../../../utils-scheduled-to-be-deleted/start-issue-agent.ts';
import { wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, type startTf } from '../../../utils/tf.ts';

const agentDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-agent-'));
  cpSync(fileURLToPath(new URL('../../../fixtures/issue-agent/agent', import.meta.url)), dir, { recursive: true });
  return dir;
};

const firstAgentRequest = async (terminal: Parameters<typeof startTf>[0]) => {
  const requests = await wiremockRequests();
  const env = wiremockEnv('subagents/working', requests.log, 'gho_issue_agent_start');
  const term = terminal(`env -C ${await gitRepo()} ${cli.join(' ')} pi`, {
    cols: 120,
    rows: 40,
    env: { ...env, PI_CODING_AGENT_DIR: agentDir(), TF_POLL_MS: '50', TF_REFRESH_MS: '200' },
  });
  await startIssueAgent(term);
  const request = await requests.next(({ url }) => url.includes('/chat/completions'));
  return request.body as string;
};

/** Without the tool, an agent can't ask Kevin a question mid-run. It must answer its own questions, as the repo's rules ask. */
test('It gives its agents no tool to ask the chat', async ({ terminal }) => {
  const body = await firstAgentRequest(terminal);
  expect(body).toContain('"tools"');
  expect(body).not.toContain('contact_supervisor');
}, 45_000);

/** The intercom prompt would tell the agent a channel exists even with the tool gone, so the instructions must be absent too. */
test('It gives its agents no instructions to ask the chat', async ({ terminal }) => {
  const body = await firstAgentRequest(terminal);
  expect(body).not.toContain('Intercom orchestration channel');
}, 45_000);
