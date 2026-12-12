/**
 * One agent and one open PR per issue: dispatch skips issues a PR already fixes, and tf closes superseded PRs (#511). Each spec drives a real tf in a terminal against a GitHub fixture and a fake model.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, vi } from 'vitest';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { wiremockRequests, requestLog } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { startTf } from '../../../utils/tf.ts';

type Term = Awaited<ReturnType<typeof startTf>>['term'];

const agentDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-agent-'));
  cpSync(fileURLToPath(new URL('../../../fixtures/issue-agent/agent', import.meta.url)), dir, { recursive: true });
  return dir;
};

const isAgent = ({ url }: { url: string }) => url.startsWith('https://llm.fixture/');
const agentTurns = (log: string) => requestLog(log).filter(isAgent);
const isRuns = ({ url }: { url: string }) => url.includes('/actions/workflows/tests.yml/runs');

// Enter opens the selected row's drilldown over the whole window, headed by its number.
const opensDrilldown = async (term: Term, number: number) => {
  term.keyEnter();
  await expectTerminal(term.getByText('PgUp PgDn scroll')).toBeVisible();
  const title = new RegExp(`^ #${number}\\b`, 'u');
  await vi.waitFor(() => {
    if (!title.test(term.getViewableBuffer()[0]?.join('') ?? '')) {
      throw new Error(`the drilldown is not #${number}'s`);
    }
  });
};

const start = async (terminal: Parameters<typeof startTf>[0], fixture: string, token: string, setUp: (cwd: string) => void = () => undefined) => {
  const requests = await wiremockRequests();
  const cwd = await gitRepo();
  setUp(cwd);
  const { term } = await startTf(terminal, {
    fixture,
    log: requests.log,
    cwd,
    env: {
      GH_TOKEN: token,
      PI_CODING_AGENT_DIR: agentDir(),
      TF_REFRESH_MS: '200',
      TF_WATCH_MS: '200',
      XDG_CONFIG_HOME: mkdtempSync(path.join(tmpdir(), 'tf-config-')),
    },
    cols: 120,
    rows: 40,
  });
  return { term, requests, cwd };
};

const refreshes = async (log: string, count: number) => {
  const before = requestLog(log).filter(isRuns).length;
  await vi.waitFor(
    () => {
      if (requestLog(log).filter(isRuns).length < before + count) {
        throw new Error('too few refreshes');
      }
    },
    { timeout: 15_000 },
  );
};

/** A second agent on a fixed issue would only open a duplicate PR. #91's open PR #95 closes it, from a branch that is not issue-91, so tf must match on what the PR closes, not its branch name. Enter after a opens #91, so a went to #91's row. */
test('a on an issue that an open pull request already fixes starts no agent and makes no worktree', async ({ terminal }) => {
  const { term, requests, cwd } = await start(terminal, 'issue-agent/fixed', 'gho_one_per_issue_open');
  await expectTerminal(term.getByText(/#91\s+●/)).toBeVisible({ timeout: 15_000 });
  term.keyUp();
  await expectTerminal(term.getByText(/Esc back · a agent/)).toBeVisible();
  term.write('a');
  await refreshes(requests.log, 10);
  expect(agentTurns(requests.log)).toEqual([]);
  expect(existsSync(path.join(cwd, '.worktrees', 'issue-91'))).toBe(false);
  await opensDrilldown(term, 91);
}, 45_000);

const closes =
  (number: number) =>
  ({ method, url, body }: { method: string; url: string; body: string }) =>
    method === 'PATCH' && url.endsWith(`/pulls/${number}`) && JSON.parse(body).state === 'closed';

/** Open PRs #95 and #97 both close #91, and so does draft #93. tf keeps the newest open one, closes #95 with a comment naming #97, and leaves the draft alone. */
test('When two open pull requests fix an issue with an agent, tf closes the older one and says which it keeps', async ({ terminal }) => {
  const { requests } = await start(terminal, 'issue-agent/duplicate', 'gho_one_per_issue_duplicate', cwd =>
    execFileSync('git', ['worktree', 'add', '-q', '.worktrees/issue-91', '-b', 'issue-91', 'origin/main'], { cwd }),
  );
  await requests.next(closes(95));
  const comment = requestLog(requests.log).find(({ method, url }) => method === 'POST' && url.endsWith('/issues/95/comments'));
  expect(JSON.parse(comment?.body ?? '{}').body).toContain('#97');
  await refreshes(requests.log, 5);
  expect(requestLog(requests.log).filter(request => closes(97)(request) || closes(93)(request))).toEqual([]);
}, 45_000);
