/** 05-pull-request/04-agent, seen through the web pane. Specs moved from tests/specs-backup, one describe per old file. */
// biome-ignore-all lint/style/noExcessiveLinesPerFile: merged from specs-backup; shrinks as these specs move to tests/utils.
import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';
import { afterAll } from 'vitest';
import { beforeAll } from 'vitest';
import { expect } from 'vitest';
import { onTestFinished } from 'vitest';
import { test } from 'vitest';
import { chatSession } from '../../../utils-scheduled-to-be-deleted/chat-session.ts';
import { sessionEnv } from '../../../utils-scheduled-to-be-deleted/chat-session.ts';
import { wiremockEnv } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { wiremockRequests } from '../../../utils-scheduled-to-be-deleted/wiremock.ts';
import { gitRepo } from '../../../utils-scheduled-to-be-deleted/repos.ts';
import { cli } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { startLoop } from '../../../utils-scheduled-to-be-deleted/tf.ts';
import { describe } from 'vitest';

/**
 * A failed split's card shows how its culprit's agent is doing, and opens that agent (#2870). Kevin, on a card that
 * read only "failed": "if something is failed, I'd expect to see an agent working on it, and I'd expect to be able to
 * click into that agent." Once the culprit's agent pushes a fix, the split leaves the tab instead (#2867).
 */
describe('oversight/review/review-site-system-culprit-agent', () => {
  const WAIT_MS = 20_000;
  const REPO = 'thekevinscott/twilightfactory';
  const SPLIT = 'split-19-a';

  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  const serve = (cwd: string, env: Record<string, string | undefined>) => {
    const child: ChildProcess = spawn(
      cli[0],
      [...cli.slice(1), 'review-server'],
      { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
    return new Promise<string>((resolve, reject) => {
      let out = '';
      child.stdout?.on('data', chunk => {
        out += String(chunk);
        if (out.includes('\n')) {
          resolve(out.split('\n')[0] ?? '');
        }
      });
      child.on('exit', code =>
        reject(new Error(`review-server exited ${code} before printing a URL`)),
      );
    });
  };

  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=tf', '-c', 'user.email=tf@example.com', ...args],
      { cwd, encoding: 'utf8' },
    ).trim();

  const commit = (cwd: string, from: string, file: string) => {
    git(cwd, 'checkout', '-q', '--detach', from);
    writeFileSync(path.join(cwd, file), `${file}\n`);
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-q', '-m', file);
    return git(cwd, 'rev-parse', 'HEAD');
  };

  const write = (dir: string, file: string, body: unknown) => {
    const at = path.join(dir, 'api.github.com', file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, JSON.stringify(body));
  };

  const pull = (number: number, title: string, ref: string, sha: string) => ({
    number,
    node_id: `PR_node${number}`,
    title,
    body: null,
    html_url: `https://github.com/${REPO}/pull/${number}`,
    draft: false,
    user: { login: 'thekevinbot' },
    head: { ref, sha },
    base: { ref: 'main' },
    labels: [],
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    closed_at: null,
    merged_at: null,
    auto_merge: null,
  });

  // Pull request #16 rode split-19-a alone, a half of failed train #19, and its tests failed.
  const setUp = async () => {
    const cwd = await gitRepo();
    const failed = commit(cwd, 'refs/remotes/origin/main', 'pr-16.txt');
    git(cwd, 'checkout', '-q', '--detach', 'refs/remotes/origin/main');
    git(
      cwd,
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'Fix train: pull request #16',
      failed,
    );
    const split = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'update-ref', `refs/remotes/origin/${SPLIT}`, split);
    git(cwd, 'checkout', '-q', 'main');
    writeFileSync(
      path.join(cwd, '.twilightfactory.toml'),
      '[review.server]\nport = 0\n',
    );
    const dir = mkdtempSync(path.join(tmpdir(), 'tf-culprit-agent-fixture-'));
    const repo = `repos/${REPO}`;
    const pulls = [
      pull(16, 'Break the tests', 'issue-16', failed),
      pull(21, 'Split of #19, half a', SPLIT, split),
    ];
    write(dir, `${repo}/pulls.json`, pulls);
    const detail = (number: number, title: string, body: string) => ({
      number,
      title,
      body,
      mergeable: 'MERGEABLE',
      closingIssuesReferences: { nodes: [] },
    });
    const details = {
      pr16: detail(16, 'Break the tests', ''),
      pr21: detail(
        21,
        'Split of #19, half a',
        'A train: main with these pull requests, split from a failed train.\n\n- #16',
      ),
    };
    write(dir, 'graphql#PullRequestDetails.json', {
      data: { repository: details },
    });
    // biome-ignore lint/security/noSecrets: a GraphQL operation's name, not a secret
    write(dir, 'graphql#PullRequestRecords.json', {
      data: {
        repository: {
          pullRequests: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: pulls.map(item => {
              const listed = item as {
                number: number;
                title?: string;
                body?: string | null;
                draft?: boolean;
                head: { ref: string; sha: string };
                base?: { ref: string };
              };
              const pullDetail = (
                details as Record<
                  string,
                  | {
                      title?: string;
                      body?: string;
                      mergeable?: string;
                      closingIssuesReferences?: { nodes: { number: number }[] };
                    }
                  | null
                  | undefined
                >
              )[`pr${listed.number}`];
              return {
                number: listed.number,
                title: pullDetail?.title ?? listed.title ?? '',
                body: pullDetail?.body ?? listed.body ?? '',
                url: `https://github.com/${REPO}/pull/${listed.number}`,
                author: { login: 'thekevinbot' },
                headRefName: listed.head.ref,
                baseRefName: listed.base?.ref ?? 'main',
                headRefOid: listed.head.sha,
                state: 'OPEN',
                isDraft: listed.draft ?? false,
                mergeable:
                  pullDetail?.mergeable === 'CONFLICTING'
                    ? 'CONFLICTING'
                    : 'MERGEABLE',
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-01T00:00:00Z',
                mergedAt: null,
                mergeCommit: null,
                closingIssuesReferences: {
                  nodes: pullDetail?.closingIssuesReferences?.nodes ?? [],
                },
                comments: { nodes: [] },
                reviewThreads: { nodes: [] },
              };
            }),
          },
        },
      },
    });
    write(
      dir,
      `${repo}/actions/workflows/train-tests.yml/runs?head_sha=${split}.json`,
      {
        total_count: 1,
        workflow_runs: [
          {
            id: 4242,
            status: 'completed',
            conclusion: 'failure',
            head_sha: split,
            display_title: 'Tests',
            html_url: `https://github.com/${REPO}/actions/runs/4242`,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:10:00Z',
            run_started_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
    );
    return { cwd, dir };
  };

  // The agent machine's state file in #16's worktree, as the mod keeps it while its subagent runs.
  const agentWorking = (cwd: string) => {
    const folder = path.join(cwd, '.worktrees', 'issue-16', '.state', 'pr');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, 'agent.json'),
      JSON.stringify({ state: 'working', tries: 1, pid: process.pid }),
    );
  };

  // A running subagent beside the session's transcript, where Claude Code keeps it.
  const subagent = (
    transcript: string,
    id: string,
    description: string,
    says: string,
  ) => {
    const folder = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, `agent-${id}.meta.json`),
      JSON.stringify({
        agentType: 'tf:tf-worker',
        cwd: '/work/issue-16',
        description,
      }),
    );
    appendFileSync(
      path.join(folder, `agent-${id}.jsonl`),
      `${JSON.stringify({ isSidechain: true, agentId: id, timestamp: new Date().toISOString(), type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: says }] } })}\n`,
    );
  };

  const card = (page: Page) =>
    page.locator(`section.lane[data-branch="${SPLIT}"]`);

  const openSystem = async (page: Page, url: string) => {
    await page.goto(url);
    await page
      .locator('nav.pages')
      .getByRole('link', { name: 'trains', exact: true })
      .click();
    await card(page).waitFor({ timeout: WAIT_MS });
  };

  /**
   * Before the culprit's agent starts, the card says so. Once it works, the card says it is working, and clicking that
   * opens the agent's own messages in the chat.
   */
  test("A failed split's card shows its culprit's agent, not started and then working, and clicking it opens the agent", async () => {
    const { cwd, dir } = await setUp();
    const { log } = await wiremockRequests();
    const env = startLoop(cwd, {
      ...process.env,
      ...wiremockEnv(dir, log, 'gho_review'),
      ...sessionEnv(),
    });
    const session = chatSession(cwd, env, [
      { role: 'user', text: 'Watch the trains.' },
    ]);
    const url = await serve(cwd, env);
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    onTestFinished(() => page.close());
    await openSystem(page, url);

    expect(await card(page).locator('header .state').textContent()).toBe(
      'failed',
    );
    await expect
      .poll(() => card(page).locator('.agent').textContent(), {
        timeout: WAIT_MS,
      })
      .toBe('pr #16 not started');

    agentWorking(cwd);
    subagent(
      session.transcript,
      'p16',
      'pr #16',
      'Found why the split failed.',
    );
    const agent = card(page).getByRole('button', { name: 'pr #16 working' });
    await agent.waitFor({ timeout: WAIT_MS });
    const entry = page
      .getByRole('complementary', { name: 'chat' })
      .getByRole('list', { name: 'agents' })
      .getByRole('listitem')
      .filter({ hasText: 'pr #16' });
    await entry.waitFor({ timeout: WAIT_MS });

    await agent.click();
    await expect
      .poll(
        () =>
          entry
            .getByRole('button', { name: /pr #16/ })
            .getAttribute('aria-expanded'),
        { timeout: WAIT_MS },
      )
      .toBe('true');
    await expect
      .poll(() => entry.textContent(), { timeout: WAIT_MS })
      .toContain('Found why the split failed.');
  }, 90_000);
});
