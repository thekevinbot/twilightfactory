import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

export interface Request {
  method: string;
  url: string;
  authorization: string | null;
  ifNoneMatch: string | undefined;
  body: string;
}

const FILE = /^(?<route>[^#?@~]+?)(?<operation>#[^?@.~]+)?(?<query>\?[^@~]*?)?(?:@(?<step>\d+))?(?:~(?<delay>\d+))?(?:\.(?<status>\d{3}))?\.json$/;

interface Fixture {
  file: string;
  route: string;
  operation?: string;
  query: URLSearchParams;
  step: number;
  delay: number;
  status: number;
}

const fixtures = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .sort()
    .flatMap((file): Fixture[] => {
      const parts = FILE.exec(file)?.groups;
      if (!parts?.route || /\.(?:headers|delay)\.json$/.test(file) || !parts.route.split('/')[0]?.includes('.')) {
        return [];
      }
      return [
        {
          file: path.join(dir, file),
          route: parts.route,
          operation: parts.operation?.slice(1),
          query: new URLSearchParams(parts.query?.slice(1) ?? ''),
          step: Number(parts.step ?? 0),
          delay: Number(parts.delay ?? 0),
          status: Number(parts.status ?? 200),
        },
      ];
    });

const rank = ({ operation, query }: Fixture) => (operation ? 1000 : 0) + query.size;
const key = ({ route, operation, query }: Fixture) => `${route}#${operation ?? ''}?${query}`;

interface Sent {
  query?: string;
  variables?: Record<string, unknown>;
}

const matching = (dir: string, url: URL, sent: Sent) => {
  const route = `${url.host}${url.pathname}`.replace(/\/$/, '');
  const operation = (name: string) => new RegExp(`(?:query|mutation|subscription)\\s+${name}\\b`).test(sent.query ?? '');
  const queried = ([name, value]: [string, string]) => url.searchParams.getAll(name).includes(value) || String(sent.variables?.[name]) === value;
  const matches = fixtures(dir)
    .filter(candidate => candidate.route === route && (!candidate.operation || operation(candidate.operation)) && [...candidate.query].every(queried))
    .sort((a, b) => rank(b) - rank(a));
  const [first] = matches;
  return first ? matches.filter(candidate => key(candidate) === key(first)) : [];
};

const respond = async (chosen: Fixture, ifNoneMatch: string | null) => {
  const sidecar = (suffix: string) => chosen.file.replace(/\.json$/, `.${suffix}.json`);
  const extra: Record<string, string> = existsSync(sidecar('headers')) ? JSON.parse(readFileSync(sidecar('headers'), 'utf8')) : {};
  const delay = existsSync(sidecar('delay')) ? Number(readFileSync(sidecar('delay'), 'utf8')) : chosen.delay;
  if (chosen.status === 0) {
    return new Promise<Response>(() => {
      // A 000 fixture never answers.
    });
  }
  if (delay) {
    await new Promise(resolve => {
      setTimeout(resolve, delay);
    });
  }
  if (extra.etag && ifNoneMatch === extra.etag) {
    return new Response(null, { status: 304, headers: extra });
  }
  return new Response(chosen.status === 204 ? null : readFileSync(chosen.file, 'utf8'), {
    status: chosen.status,
    headers: { 'content-type': 'application/json', ...extra },
  });
};

// Answers each request from the recorded files under tests/fixtures/<fixture> (or an absolute folder), read on every
// request so a spec can rewrite them. Same names as the WireMock replay: #Operation, ?query, @step, ~delay, .status,
// and a .headers.json sidecar whose etag turns a matching If-None-Match into a 304.
export const replay = (fixture: string) => {
  const dir = path.isAbsolute(fixture) ? fixture : fileURLToPath(new URL(`../../../tests/fixtures/${fixture}`, import.meta.url));
  const requests: Request[] = [];
  const steps = new Map<string, number>();
  const pick = (best: Fixture[]) => {
    const sequence = best.filter(candidate => candidate.step).sort((a, b) => a.step - b.step);
    const [first] = sequence;
    if (!first) {
      return best.toSorted((a, b) => Number(a.status !== 200) - Number(b.status !== 200))[0];
    }
    const at = steps.get(key(first)) ?? 0;
    steps.set(key(first), at + 1);
    return sequence[Math.min(at, sequence.length - 1)];
  };
  const fetch = async (input: string | URL | globalThis.Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? init.body : '';
    const method = init.method ?? 'GET';
    requests.push({ method, url: url.href, authorization: headers.get('authorization'), ifNoneMatch: headers.get('if-none-match') ?? undefined, body });
    const chosen = pick(matching(dir, url, body ? (JSON.parse(body) as Sent) : {}));
    return chosen
      ? respond(chosen, headers.get('if-none-match'))
      : new Response(JSON.stringify({ message: `No fixture for ${method} ${url.href}` }), { status: 404 });
  };
  vi.stubGlobal('fetch', fetch);
  return { fetch, requests };
};
