import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, vi } from 'vitest';
import { admin } from './wiremock-admin.ts';
import { loadAndFollow } from './wiremock-follow.ts';
import { fixturePath, forRepo, id, installationId, regexEscape, wiremockToken } from './wiremock-names.ts';

export { fixturePath, installationId, wiremockToken } from './wiremock-names.ts';

interface Request {
  method: string;
  url: string;
  authorization: string | null;
  ifNoneMatch?: string;
  headers: Record<string, string>;
  body: string;
}

interface Session {
  fixture: string;
  token: string;
  mappings: Map<string, string>;
  scenarios: Map<string, string>;
  requests: Map<string, Request>;
  since: string;
}

const sessions = new Map<string, Session>();
const completedAt = new WeakMap<Request, number>();
const replay = (process.env.NETWORK ?? 'replay') === 'replay';
export const sessionFixtures = new Map<string, string>();
export const sessionLogs = new Map<string, string>();
// The repository each log's fixtures answer for, when a spec names one of its own.
export const sessionRepos = new Map<string, string>();
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep the fixture suffix grammar and its precedence together in the one converter.
const load = (log: string, session: Session) => {
  if (session.mappings.size > 0) {
    const { scenarios } = admin<{ scenarios: { name: string; state: string }[] }>('scenarios');
    for (const scenario of scenarios) {
      if (scenario.name.startsWith(`${id(log)}-`)) {
        session.scenarios.set(scenario.name, scenario.state);
      }
    }
  }
  const groups = new Map<string, { file: string; step: number; status: number; delay: number }[]>();
  const files = readdirSync(session.fixture, { recursive: true, encoding: 'utf8' }).sort();
  for (const file of files) {
    const parts = /^(?<route>[^#?@~]+?)(?<selector>(?:#[^?@.~]+)?(?:\?[^@~]*?)?)(?:@(?<step>\d+))?(?:~(?<delay>\d+))?(?:\.(?<status>\d{3}))?\.json$/.exec(
      file,
    )?.groups;
    if (!parts || /\.(?:headers|delay)\.json$/.test(file) || !parts.route?.split('/')[0]?.includes('.')) {
      continue;
    }
    const key = `${parts.route}${parts.selector}`;
    const group = groups.get(key) ?? [];
    group.push({ file, step: Number(parts.step ?? 0), status: Number(parts.status ?? 200), delay: Number(parts.delay ?? 0) });
    groups.set(key, group);
  }
  const mappings: { id: string; [key: string]: unknown }[] = [];
  const ordered = [...groups].sort(([a], [b]) => {
    const rank = (key: string) => (key.includes('#') ? 1000 : 0) + new URLSearchParams(key.split('?')[1]).size;
    return rank(b) - rank(a) || a.localeCompare(b);
  });
  for (const [priority, [key, candidates]] of ordered.entries()) {
    const route = key.split(/[#?]/u)[0] ?? '';
    const matchSuffix = key.slice(route.length);
    const operation = matchSuffix.startsWith('#') ? matchSuffix.slice(1).split('?')[0] : undefined;
    const query = new URLSearchParams(key.includes('?') ? key.slice(key.indexOf('?') + 1) : '');
    const [host, ...segments] = route.split('/');
    const urlPath = forRepo(`/${segments.join('/')}`, sessionRepos.get(log)).replace('/app/installations/456/', `/app/installations/${installationId(log)}/`);
    const headers: Record<string, unknown> = { Host: { equalTo: host }, Authorization: { matches: `(?i)(?:token|bearer) .*_${regexEscape(log)}` } };
    const bodyPatterns: Record<string, unknown>[] = [];
    if (urlPath.includes('/app/installations/')) {
      headers.Authorization = { matches: '(?i)bearer .+' };
    } else if (host === 'github.com' && urlPath.startsWith('/login/')) {
      headers.Authorization = undefined;
      bodyPatterns.push({ matchesJsonPath: { expression: '$.client_id', equalTo: wiremockToken(log, 'Iv1.fixtureclientid') } });
    }
    if (operation) {
      bodyPatterns.push({
        or: [
          { matchesJsonPath: { expression: '$.operationName', equalTo: operation } },
          {
            and: [
              { matchesJsonPath: { expression: '$.operationName', absent: true } },
              {
                matchesJsonPath: {
                  expression: '$.query',
                  matches: `(?s)^(?:\\s|#[^\\n]*(?:\\n|$))*(?:query|mutation|subscription)\\s+${regexEscape(operation)}\\b.*`,
                },
              },
            ],
          },
        ],
      });
    }
    let selectors = [{ queryParameters: {} as Record<string, unknown>, bodyPatterns }];
    for (const [name, value] of query) {
      selectors = selectors.flatMap(selector => [
        {
          ...selector,
          queryParameters: {
            ...selector.queryParameters,
            [name]: {
              includes: [...((selector.queryParameters[name] as { includes: { equalTo: string }[] } | undefined)?.includes ?? []), { equalTo: value }],
            },
          },
        },
        ...(urlPath.endsWith('/graphql')
          ? [
              {
                ...selector,
                bodyPatterns: [...selector.bodyPatterns, { matchesJsonPath: { expression: `$.variables[${JSON.stringify(name)}]`, equalTo: value } }],
              },
            ]
          : []),
      ]);
    }
    const steps = candidates.filter(candidate => candidate.step).sort((a, b) => a.step - b.step);
    const chosen = steps.length > 0 ? steps : candidates.sort((a, b) => Number(a.status !== 200) - Number(b.status !== 200)).slice(0, 1);
    for (const [index, candidate] of chosen.entries()) {
      const file = path.join(session.fixture, candidate.file);
      const sidecar = (suffix: string) => file.replace(/\.json$/, `.${suffix}.json`);
      const responseHeaders: Record<string, string> = existsSync(sidecar('headers')) ? JSON.parse(readFileSync(sidecar('headers'), 'utf8')) : {};
      const body = readFileSync(file, 'utf8').replace(
        /"(?<field>token|access_token|device_code)"\s*:\s*"(?<value>[^"]+)"/g,
        (_match, field: string, value: string) => `${JSON.stringify(field)}:${JSON.stringify(wiremockToken(log, value))}`,
      );
      const scenario =
        steps.length > 0
          ? {
              scenarioName: `${id(log)}-${id(path.join(session.fixture, key))}`,
              requiredScenarioState: index ? String(index) : 'Started',
              ...(index < steps.length - 1 ? { newScenarioState: String(index + 1) } : {}),
            }
          : {};
      const delay = existsSync(sidecar('delay')) ? Number(readFileSync(sidecar('delay'), 'utf8')) : candidate.delay;
      const mapping = {
        id: id(`${log}:${file}`),
        metadata: { log },
        priority: (priority + 1) * 2,
        ...scenario,
        request: { method: 'ANY', urlPath, headers },
        response: {
          status: candidate.status || 200,
          body,
          headers: { 'content-type': 'application/json', ...responseHeaders },
          // 000 fixtures outlast every spec timeout; WireMock requires a finite delay.
          fixedDelayMilliseconds: candidate.status === 0 ? 2_147_483_647 : delay,
        },
      };
      for (const [variant, selector] of selectors.entries()) {
        const selected = { ...mapping, id: id(`${log}:${file}:${variant}`), request: { ...mapping.request, ...selector } };
        mappings.push(selected);
        if (responseHeaders.etag) {
          mappings.push({
            ...selected,
            id: id(`${log}:${file}:${variant}:etag`),
            priority: mapping.priority - 1,
            request: { ...selected.request, headers: { ...headers, 'If-None-Match': { equalTo: responseHeaders.etag } } },
            response: { ...mapping.response, status: 304, body: '', headers: responseHeaders },
          });
        }
      }
    }
  }
  const current = new Map(mappings.map(mapping => [mapping.id, JSON.stringify(mapping)]));
  const changed = mappings.filter(mapping => session.mappings.get(mapping.id) !== current.get(mapping.id));
  if (changed.length > 0) {
    admin('mappings/import', { mappings: changed });
  }
  for (const previous of session.mappings.keys()) {
    if (!current.has(previous)) {
      admin(`mappings/${previous}`, undefined, 'DELETE');
    }
  }
  const scenarioNames = new Set(changed.map(mapping => mapping.scenarioName).filter((name): name is string => typeof name === 'string'));
  for (const name of scenarioNames) {
    const state = session.scenarios.get(name);
    if (state !== undefined) {
      admin(`scenarios/${encodeURIComponent(name)}/state`, { state }, 'PUT');
    }
  }
  session.mappings = current;
};

export const wiremockEnv = (fixture: string, log: string = randomUUID(), token?: string, repo?: string): Record<string, string> => {
  sessionRepos.set(log, repo ?? sessionRepos.get(log) ?? '');
  if (!replay) {
    const liveToken = token ?? process.env.GH_TOKEN ?? '';
    sessionFixtures.set(liveToken, fixturePath(fixture));
    sessionLogs.set(liveToken, log);
    return token === undefined ? {} : { GH_TOKEN: token };
  }
  const previous = sessions.get(log);
  const session: Session = previous ?? {
    fixture: '',
    token: '',
    mappings: new Map(),
    scenarios: new Map(),
    requests: new Map(),
    since: new Date(Date.now() - 1000).toISOString(),
  };
  if (token !== undefined || !previous) {
    session.token = token === '' ? '' : wiremockToken(log, token ?? 'gho_fixture');
  }
  const dir = fixturePath(fixture);
  session.fixture = dir;
  sessions.set(log, session);
  loadAndFollow(log, dir, () => load(log, session));
  sessionFixtures.set(session.token, dir);
  sessionLogs.set(session.token, log);
  return {
    GH_TOKEN: session.token,
    ANTHROPIC_AUTH_TOKEN: session.token,
    ANTHROPIC_BASE_URL: 'https://anthropic.test',
    TF_GITHUB_CLIENT_ID: wiremockToken(log, 'Iv1.fixtureclientid'),
  };
};

export const requestLog = (log: string): Request[] => {
  const session = sessions.get(log);
  if (!(session && replay)) {
    return [];
  }
  const { requests } = admin<{
    requests: {
      id: string;
      timing: { totalTime: number };
      request: { loggedDate: number; method: string; absoluteUrl: string; headers: Record<string, string | string[]>; body?: string };
    }[];
  }>(`requests?since=${encodeURIComponent(session.since)}`);
  return requests.toReversed().flatMap(event => {
    const { request } = event;
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), [value].flat().join(', ')]));
    if (
      !(
        headers.authorization?.endsWith(`_${log}`) ||
        request.body?.includes(wiremockToken(log, 'Iv1.fixtureclientid')) ||
        request.absoluteUrl.includes(`/app/installations/${installationId(log)}/`)
      )
    ) {
      return [];
    }
    const cached = session.requests.get(event.id) ?? {
      method: request.method,
      url: request.absoluteUrl,
      authorization: headers.authorization ?? null,
      ifNoneMatch: headers['if-none-match'],
      headers,
      body: request.body ?? '',
    };
    session.requests.set(event.id, cached);
    completedAt.set(cached, request.loggedDate + event.timing.totalTime);
    return [cached];
  });
};

// Points a session at the next test's fixture, forgets its requests and restarts its sequences, for a loop shared by a
// file's tests (#3669).
export const wiremockReset = (log: string, fixture: string) => {
  const session = sessions.get(log);
  if (session && replay) {
    session.requests.clear();
    session.since = new Date().toISOString();
    const { scenarios } = admin<{ scenarios: { name: string }[] }>('scenarios');
    for (const { name } of scenarios) {
      if (name.startsWith(`${id(log)}-`)) {
        admin(`scenarios/${encodeURIComponent(name)}/state`, { state: 'Started' }, 'PUT');
        session.scenarios.set(name, 'Started');
      }
    }
  }
  wiremockEnv(fixture, log);
};

export const wiremockRequests = async () => {
  const log = randomUUID();
  return {
    log,
    next: async (match: (request: Request) => boolean): Promise<Request> => {
      if (!replay) {
        throw new Error('WireMock request assertions require NETWORK=replay; live traffic goes directly to the internet.');
      }
      const ready = (request: Request) => (completedAt.get(request) ?? 0) <= Date.now() && match(request);
      const pending = (): never => {
        throw new Error('No matching request yet');
      };
      return vi.waitFor(() => requestLog(log).find(ready) ?? pending(), { timeout: 60_000, interval: 25 });
    },
  };
};

afterAll(() => {
  for (const log of sessions.keys()) {
    admin('mappings/remove-by-metadata', { matchesJsonPath: { expression: '$.log', equalTo: log } });
    admin('requests/remove-by-metadata', { matchesJsonPath: { expression: '$.log', equalTo: log } });
  }
});
