import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startSync, type Sync } from '../src/sync/sync.ts';

export const REPO = 'acme/widgets';
const AT = `/repos/${REPO}`;

const admin = async (route: string, body?: unknown) => {
  const response = await fetch(`${process.env.WIREMOCK_URL}/__admin/${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw new Error(`WireMock ${route}: ${response.status} ${await response.text()}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
};

export interface Logged {
  method: string;
  url: string;
  body: string;
  status: number;
}

interface Answer {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
}

const LOGGED = 500;
const ISO = '2026-12-14T00:00:00Z';

export const issueNode = (number: number, fields: Record<string, unknown> = {}) => ({
  kind: 'Issue',
  databaseId: 1000 + number,
  number,
  title: `Issue ${number}`,
  body: '',
  state: 'OPEN',
  stateReason: null,
  url: `https://github.com/${REPO}/issues/${number}`,
  createdAt: ISO,
  updatedAt: ISO,
  closedAt: null,
  author: { kind: 'User', login: 'kevin' },
  labels: { nodes: [] },
  parent: null,
  blockedBy: { nodes: [] },
  comments: { nodes: [] },
  ...fields,
});

export const pullNode = (number: number, fields: Record<string, unknown> = {}) => ({
  kind: 'PullRequest',
  id: `PR_${number}`,
  databaseId: 2000 + number,
  number,
  title: `Pull request ${number}`,
  body: '',
  url: `https://github.com/${REPO}/pull/${number}`,
  author: { kind: 'User', login: 'thekevinbot' },
  headRefName: `issue-${number}`,
  baseRefName: 'main',
  headRefOid: `head${number}`,
  headRepositoryOwner: { login: 'acme' },
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  createdAt: ISO,
  updatedAt: ISO,
  closedAt: null,
  mergedAt: null,
  mergeCommit: null,
  autoMergeRequest: null,
  labels: { nodes: [] },
  closingIssuesReferences: { nodes: [] },
  comments: { nodes: [] },
  reviewThreads: { nodes: [] },
  ...fields,
});

export const listed = (number: number, updated = ISO, pull = false) => ({
  number,
  updated_at: updated,
  ...(pull ? { pull_request: {} } : {}),
});

export const run = (id: number, fields: Record<string, unknown> = {}) => ({
  id,
  name: 'Tests',
  display_title: 'Tests',
  path: '.github/workflows/tests.yml',
  head_branch: 'main',
  head_sha: 'main1',
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  pull_requests: [],
  created_at: ISO,
  run_started_at: ISO,
  updated_at: ISO,
  html_url: `https://github.com/${REPO}/actions/runs/${id}`,
  ...fields,
});

// GitHub as WireMock answers it for one spec. Each spec has its own token, so specs running at once never meet.
export const github = async () => {
  const token = `ghp_${randomUUID().replaceAll('-', '')}`;
  const dir = await mkdtemp(path.join(tmpdir(), 'gh-sync-'));
  const items = new Map<number, unknown>();
  const blocks = new Map<number, unknown>();
  let open: unknown[] = [];
  let main = { name: 'main', target: { oid: 'main1' } };

  const mapping = (priority: number, request: Record<string, unknown>, answer: Answer) => ({
    priority,
    metadata: { token },
    request: { ...request, headers: { ...(request.headers as object), Authorization: { contains: token } } },
    response: {
      status: answer.status ?? 200,
      ...(answer.text === undefined ? { jsonBody: answer.body ?? {} } : { body: answer.text }),
      headers: { 'content-type': 'application/json', ...answer.headers },
    },
  });

  const add = (mappings: unknown[]) => admin('mappings/import', { mappings });

  // A REST answer for one path, matched with its query. Later answers for the same path win.
  // With headers, the answer wins over one without, as for a conditional request.
  const rest = (method: string, urlPattern: string, answer: Answer, headers?: Record<string, unknown>) =>
    add([mapping(headers ? 1 : 2, { method, urlPattern: `${AT}${urlPattern}`, ...(headers ? { headers } : {}) }, answer)]);

  const answerGraphql = async (body: unknown, headers: Record<string, string> = {}) => {
    await admin('mappings/remove-by-metadata', { matchesJsonPath: { expression: '$.graphql', equalTo: token } });
    await admin('mappings/import', {
      mappings: [
        {
          priority: 1,
          metadata: { token, graphql: token },
          request: { method: 'POST', url: '/graphql', headers: { Authorization: { contains: token } } },
          response: { status: 200, jsonBody: body, headers: { 'content-type': 'application/json', ...headers } },
        },
      ],
    });
  };

  const graphql = () => {
    const repository: Record<string, unknown> = { defaultBranchRef: main, open: { nodes: open } };
    for (const [number, node] of items) {
      repository[`n${number}`] = node;
    }
    for (const [number, node] of blocks) {
      repository[`b${number}`] = node;
    }
    return answerGraphql({ data: { repository } });
  };

  await add([
    mapping(9, { method: 'GET', urlPattern: `${AT}/issues\\?.*` }, { body: [] }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/actions/runs\\?.*` }, { body: { total_count: 0, workflow_runs: [] } }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/git/ref/heads/.*` }, { body: { object: { sha: 'main1' } } }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/commits/[^/]+/statuses.*` }, { body: [] }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/commits/[^/]+/check-runs.*` }, { body: { total_count: 0, check_runs: [] } }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/releases.*` }, { body: [] }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/compare/.*` }, { body: { ahead_by: 0, files: [] } }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/pulls/\\d+/files.*` }, { body: [] }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/actions/runs/\\d+/jobs.*` }, { body: { total_count: 0, jobs: [] } }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/check-runs/\\d+/annotations.*` }, { body: [] }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/actions/jobs/\\d+/logs` }, { text: '' }),
    mapping(9, { method: 'GET', urlPattern: `${AT}/rulesets.*` }, { body: [] }),
  ]);
  await graphql();

  const requests = async (): Promise<Logged[]> => {
    const { requests: logged } = (await admin(`requests?limit=${LOGGED}`)) as {
      requests: { request: { method: string; url: string; body: string; headers: Record<string, string> }; response: { status: number } }[];
    };
    return logged
      .filter(({ request }) => request.headers.Authorization?.includes(token))
      .map(({ request, response }) => ({ method: request.method, url: request.url, body: request.body, status: response.status }))
      .reverse();
  };

  const syncs: Sync[] = [];
  const errors: string[] = [];

  return {
    token,
    dir,
    rest,
    requests,
    // What GraphQL answers for an issue or pull request.
    item: async (number: number, node: unknown) => {
      items.set(number, node);
      await graphql();
    },
    items: async (nodes: { number: number }[]) => {
      for (const node of nodes) {
        items.set(node.number, node);
      }
      await graphql();
    },
    // What GraphQL answers for a blocked pull request's checks.
    blocked: async (number: number, node: unknown) => {
      blocks.set(number, node);
      await graphql();
    },
    // A raw GraphQL answer, such as an error.
    graphqlAnswer: answerGraphql,
    openPulls: async (nodes: unknown[]) => {
      open = nodes;
      await graphql();
    },
    // main's head, as both its ref and GraphQL answer it.
    mainAt: async (sha: string) => {
      main = { name: 'main', target: { oid: sha } };
      await rest('GET', '/git/ref/heads/main', { body: { object: { sha } } });
      await graphql();
    },
    start: (options: { gh?: string; intervalMs?: number; slowMs?: number; socket?: string } = {}) => {
      const sync = startSync({
        dir,
        repo: REPO,
        token,
        base: process.env.WIREMOCK_URL,
        intervalMs: options.intervalMs ?? 60_000,
        ...(options.slowMs === undefined ? {} : { slowMs: options.slowMs }),
        onError: (family, error) => {
          errors.push(`${family}: ${error instanceof Error ? error.message : String(error)}`);
        },
        ...(options.gh ? { gh: options.gh } : {}),
        ...(options.socket ? { socket: options.socket } : {}),
      });
      syncs.push(sync);
      return sync;
    },
    file: async <T = Record<string, unknown>>(name: string): Promise<T | undefined> => {
      try {
        return JSON.parse(await readFile(path.join(dir, name), 'utf8')) as T;
      } catch {
        return undefined;
      }
    },
    text: (name: string) => readFile(path.join(dir, name), 'utf8').catch(() => undefined),
    modified: async (name: string) => (await stat(path.join(dir, name))).mtimeMs,
    // Every error the sync reported; a spec that expects none fails on any.
    errors,
    stop: async () => {
      for (const sync of syncs) {
        sync.stop();
      }
      if (errors.length > 0) {
        throw new Error(`The sync failed: ${errors.join('; ')}`);
      }
      await admin('mappings/remove-by-metadata', { matchesJsonPath: { expression: '$.token', equalTo: token } });
    },
  };
};

// A stand-in for the gh CLI's Event Streams: `subscription create` answers one subscription, and `listen` prints each
// line appended to `<dir>/events-<number>` as it arrives. A shell script, since a node one takes too long to start.
export const fakeGh = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'gh-cli-'));
  const bin = path.join(dir, 'gh');
  await writeFile(
    bin,
    `#!/bin/sh
dir=${JSON.stringify(dir)}
echo "$*" >> "$dir/calls"
case "$1 $2 $3" in
  'event subscription create') echo "{\\"id\\":\\"sub-\${5##*/}\\",\\"expiresAt\\":\\"2099-01-01T00:00:00Z\\"}" ;;
  'event listen '*) touch "$dir/events-\${4#sub-}"; exec tail -s 0.01 -n +1 -f "$dir/events-\${4#sub-}" ;;
esac
`,
  );
  await chmod(bin, 0o755);
  return {
    bin,
    calls: async () => (await readFile(path.join(dir, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean),
    emit: (number: number, type: string) => writeFile(path.join(dir, `events-${number}`), `${JSON.stringify({ type, data: {} })}\n`, { flag: 'a' }),
  };
};

// Waits for `check` to hold, for at most `ms`.
export const until = async (check: () => Promise<boolean>, ms = 300) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) {
      return;
    }
    await new Promise(resolve => {
      setTimeout(resolve, 5);
    });
  }
  throw new Error(`timed out waiting for ${check.toString()}`);
};
