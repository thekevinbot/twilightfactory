import { randomUUID } from 'node:crypto';

const admin = async (route: string, init?: RequestInit) => {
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

interface Logged {
  request: {
    method: string;
    absoluteUrl: string;
    body: string;
    headers: Record<string, string>;
  };
  response: { status: number };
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
  { issues = [] }: { issues?: Issue[] } = {},
) => {
  const token = `ghp_${randomUUID().replaceAll('-', '')}`;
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
  ) => ({
    priority,
    metadata: { token },
    request: {
      method,
      urlPathPattern,
      headers: { Authorization: { contains: token } },
    },
    response: {
      status: 200,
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
  const requests = async () => {
    // biome-ignore lint/security/noSecrets: a WireMock admin route, not a secret.
    const { requests: logged } = (await admin('requests?limit=1000')) as {
      requests: Logged[];
    };
    return logged
      .filter(({ request }) => request.headers.Authorization?.includes(token))
      .map(({ request, response }) =>
        Object.assign(request, { status: response.status }),
      );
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
  // Requests none of the idle repo's answers matched, which WireMock fails with a 502.
  const unanswered = async () =>
    (await requests())
      .filter(({ status }) => status !== 200)
      .map(
        ({ method, absoluteUrl, status }) =>
          `${status} ${method} ${absoluteUrl}`,
      );
  return { env: { GH_TOKEN: token }, requests, writes, unanswered, stop };
};
