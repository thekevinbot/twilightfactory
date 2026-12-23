import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const admin = async (route: string, init?: RequestInit) => {
  const response = await fetch(
    `${process.env.WIREMOCK_URL}/__admin/${route}`,
    init,
  );
  if (!response.ok) {
    throw new Error(
      `WireMock ${init?.method ?? 'GET'} ${route}: ${response.status} ${await response.text()}`,
    );
  }
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
};

// Each pull request tf opens gets a number of its own, as on GitHub.
const openedPull = <T extends { response: object }>(
  mapping: T,
  repo: string,
) => ({
  ...mapping,
  response: {
    ...mapping.response,
    transformers: ['response-template'],
    body: `{{#assign 'n'}}{{randomInt lower=1000 upper=999999}}{{/assign}}{"number":{{n}},"node_id":"PR_{{n}}","html_url":"https://github.com/${repo}/pull/{{n}}"}`,
  },
});

interface Logged {
  method: string;
  absoluteUrl: string;
  body: string;
  headers: Record<string, string>;
  loggedDate: number;
}

interface Issue {
  number: number;
  title: string;
}

// GitHub, as WireMock answers it for one repository: main's head has passed its tests, and nothing is open but `issues`.
// Each call gets its own token, so specs running at once never see each other's requests.
export const idleGitHub = async (
  repo: string,
  sha: string,
  {
    issues = [],
    refuseDispatch = false,
    refusePulls,
    app,
  }: {
    issues?: Issue[];
    refuseDispatch?: boolean;
    // GitHub refuses every pull request tf opens, with this reason.
    refusePulls?: string;
    // A GitHub App installation tf can mint tokens for, whose dispatches GitHub allows or denies.
    app?: 'allowed' | 'denied';
  } = {},
) => {
  const token = `ghp_${randomUUID().replaceAll('-', '')}`;
  // It contains the user's token, so the requests it signs show among this repository's.
  const appToken = `${token}_app`;
  const installationId = Math.floor(Math.random() * 1e9);
  const run = {
    id: 1,
    name: 'Tests',
    display_title: 'Tests',
    path: '.github/workflows/tests.yml',
    head_branch: 'main',
    head_sha: sha,
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-12-14T00:00:00Z',
    updated_at: '2026-12-14T00:05:00Z',
    run_started_at: '2026-12-14T00:00:00Z',
    html_url: `https://github.com/${repo}/actions/runs/1`,
  };
  const runs = { total_count: 1, workflow_runs: [run] };
  const stub = (
    priority: number,
    method: string,
    urlPathPattern: string,
    jsonBody: unknown,
    status = 200,
  ) => ({
    priority,
    metadata: { token },
    request: {
      method,
      urlPathPattern,
      headers: { Authorization: { contains: token } },
    },
    response: {
      status,
      jsonBody,
      headers: { 'content-type': 'application/json' },
    },
  });
  const base = `/repos/${repo}`;
  await admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        stub(1, 'GET', `${base}/actions(/workflows/[^/]+)?/runs`, runs),
        stub(1, 'GET', `${base}/actions/runs/[0-9]+/jobs`, {
          total_count: 0,
          jobs: [],
        }),
        stub(1, 'GET', `${base}/commits/[^/]+`, { sha }),
        stub(
          1,
          'GET',
          `${base}/issues`,
          issues.map(({ number, title }) => ({
            number,
            title,
            state: 'open',
            body: null,
            user: { login: 'thekevinbot' },
            labels: [],
            html_url: `https://github.com/${repo}/issues/${number}`,
            created_at: '2026-12-14T00:00:00Z',
            updated_at: '2026-12-14T00:00:00Z',
            closed_at: null,
          })),
        ),
        stub(1, 'POST', '/graphql', {
          data: {
            repository: {
              pullRequests: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        }),
        ...(app
          ? [
              {
                priority: 1,
                metadata: { token },
                request: {
                  method: 'POST',
                  urlPath: `/app/installations/${installationId}/access_tokens`,
                },
                response: {
                  status: 201,
                  jsonBody: {
                    token: appToken,
                    expires_at: '2099-01-01T00:00:00Z',
                  },
                  headers: { 'content-type': 'application/json' },
                },
              },
              {
                priority: 1,
                metadata: { token },
                request: {
                  method: 'POST',
                  urlPathPattern: `${base}/actions/workflows/[^/]+/dispatches`,
                  headers: { Authorization: { contains: appToken } },
                },
                response:
                  app === 'denied'
                    ? {
                        status: 403,
                        jsonBody: {
                          message: 'Resource not accessible by integration',
                        },
                        headers: { 'content-type': 'application/json' },
                      }
                    : { status: 204 },
              },
            ]
          : []),
        stub(
          2,
          'POST',
          `${base}/actions/workflows/[^/]+/dispatches`,
          refuseDispatch
            ? { message: 'Workflow does not have workflow_dispatch trigger' }
            : undefined,
          refuseDispatch ? 422 : 204,
        ),
        stub(1, 'POST', `${base}/actions/runs/[0-9]+/cancel`, {}, 202),
        stub(1, 'PATCH', `${base}/pulls/[0-9]+`, {}),
        refusePulls
          ? stub(
              1,
              'POST',
              `${base}/pulls`,
              {
                message: 'Validation Failed',
                errors: [
                  {
                    resource: 'PullRequest',
                    code: 'custom',
                    message: refusePulls,
                  },
                ],
              },
              422,
            )
          : openedPull(stub(1, 'POST', `${base}/pulls`, undefined, 201), repo),
        // No created_at, so tf takes its mark as made just now.
        stub(
          1,
          'POST',
          `${base}/statuses/[^/]+`,
          { id: 1, context: 'tf/tests', state: 'pending' },
          201,
        ),
        stub(
          1,
          'POST',
          // An issue tf files, or a comment it posts.
          `${base}/issues(/[0-9]+/comments)?`,
          {
            number: 900,
            id: 900,
            html_url: `https://github.com/${repo}/issues/900`,
          },
          201,
        ),
        stub(1, 'POST', `${base}/issues/[0-9]+/labels`, []),
        stub(1, 'PATCH', `${base}/issues/[0-9]+`, {}),
        stub(2, 'GET', `${base}/.*`, []),
      ],
    }),
  });
  const stop = () =>
    admin('mappings/remove-by-metadata', {
      method: 'POST',
      body: JSON.stringify({
        matchesJsonPath: { expression: '$.token', equalTo: token },
      }),
    }).catch(() => undefined);
  // Filtered by WireMock, as the journal holds every spec running at once.
  const requests = async () => {
    const { requests: logged } = (await admin('requests/find', {
      method: 'POST',
      body: JSON.stringify({
        method: 'ANY',
        headers: { Authorization: { contains: token } },
      }),
    })) as { requests: Logged[] };
    return logged.toSorted((a, b) => a.loggedDate - b.loggedDate);
  };
  // A write is anything but a GET or a GraphQL query.
  const writes = async () =>
    (await requests())
      .filter(
        ({ method, absoluteUrl, body }) =>
          method !== 'GET' &&
          !(
            absoluteUrl.endsWith('/graphql') &&
            !/^\s*mutation\b/.test(JSON.parse(body).query)
          ),
      )
      .map(({ method, absoluteUrl }) => `${method} ${absoluteUrl}`);
  // Requests none of the idle repo's answers matched, which WireMock answers 404.
  const unanswered = async () =>
    ((await admin('requests/unmatched')) as { requests: Logged[] }).requests
      .filter(({ headers }) => headers.Authorization?.includes(token))
      .toSorted((a, b) => a.loggedDate - b.loggedDate)
      .map(({ method, absoluteUrl }) => `404 ${method} ${absoluteUrl}`);
  // tf's config folder, holding the app's id and a throwaway key when there is an app; WireMock never checks the key.
  const config = await mkdtemp(path.join(tmpdir(), 'tf-config-'));
  if (app) {
    const dir = path.join(config, 'twilightfactory');
    await mkdir(dir);
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    await writeFile(
      path.join(dir, 'github-app.json'),
      JSON.stringify({ appId: 123, installationId }),
    );
    await writeFile(path.join(dir, 'github-app.pem'), privateKey);
  }
  // WireMock needs no second between writes, as GitHub does (#2748).
  return {
    env: { GH_TOKEN: token, TF_GITHUB_LINE_MS: '1', XDG_CONFIG_HOME: config },
    token,
    appToken,
    requests,
    writes,
    unanswered,
    stop,
  };
};
