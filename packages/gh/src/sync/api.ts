import { ApiError } from './api-error.js';
import { timed } from '../timed-fetch.js';
import { RateLimited } from './rate-limited.js';
import { room } from './room.js';

export { ApiError } from './api-error.js';
export { RateLimited } from './rate-limited.js';

export const API_VERSION = '2026-03-10';

export interface Got<T> {
  data: T;
  changed: boolean;
  next: string | undefined;
}

export interface Api {
  // How much of the rate limit is left.
  limits: Omit<ReturnType<typeof room>, 'note'>;
  // An answer is kept, so asking again costs nothing while it is unchanged. `once` keeps none, for what is read once.
  get: <T>(path: string, once?: 'once') => Promise<Got<T>>;
  pages: <T>(path: string, once?: 'once') => Promise<Got<T[]>>;
  text: (path: string) => Promise<string>;
  graphql: <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;
  send: <T>(method: string, path: string, body?: unknown) => Promise<T>;
}

const NEXT = /<(?<url>[^>]+)>;\s*rel="next"/;

const STALL_MS = 30_000;

export const api = (token: string, base = 'https://api.github.com', stallMs = STALL_MS): Api => {
  // GitHub sometimes stalls an answer, and fetch alone waits five minutes for it (#836).
  const fetch = timed(globalThis.fetch, stallMs);
  const cached = new Map<string, { etag: string; data: unknown; next: string | undefined }>();
  const limits = room();
  const headers = (extra: Record<string, string> = {}) => ({
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': API_VERSION,
    'user-agent': 'twilightfactory',
    ...extra,
  });
  const url = (path: string) => (path.startsWith('http') ? path : `${base}${path}`);
  const fail = async (response: Response, what: string): Promise<never> => {
    const reset = response.headers.get('x-ratelimit-reset');
    if (
      (response.status === 403 || response.status === 429) &&
      (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))
    ) {
      const after = Number(response.headers.get('retry-after'));
      throw new RateLimited(new Date(after > 0 ? Date.now() + after * 1000 : Number(reset) * 1000));
    }
    throw new ApiError(response.status, `${what}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  };

  const get = async <T>(path: string, once?: 'once'): Promise<Got<T>> => {
    const target = url(path);
    const known = cached.get(target);
    const response = await fetch(target, { headers: headers(known ? { 'if-none-match': known.etag } : {}) });
    limits.note(response);
    if (response.status === 304 && known) {
      return { data: known.data as T, changed: false, next: known.next };
    }
    if (!response.ok) {
      return fail(response, `GET ${path}`);
    }
    const data = (await response.json()) as T;
    const next = NEXT.exec(response.headers.get('link') ?? '')?.groups?.url;
    const etag = response.headers.get('etag');
    if (etag && !once) {
      cached.set(target, { etag, data, next });
    }
    return { data, changed: true, next };
  };

  const pages = async <T>(path: string, once?: 'once'): Promise<Got<T[]>> => {
    const all: T[] = [];
    let changed = false;
    let next: string | undefined = path;
    while (next) {
      const page: Got<T[] | { [key: string]: T[] }> = await get(next, once);
      changed ||= page.changed;
      ({ next } = page);
      all.push(...(Array.isArray(page.data) ? page.data : (Object.values(page.data).find(Array.isArray) ?? [])));
    }
    return { data: all, changed, next: undefined };
  };

  const text = async (path: string) => {
    const response = await fetch(url(path), { headers: headers() });
    if (!response.ok) {
      return fail(response, `GET ${path}`);
    }
    return response.text();
  };

  const graphql = async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
    const response = await fetch(url('/graphql'), {
      method: 'POST',
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ query, variables }),
    });
    limits.note(response);
    if (!response.ok) {
      return fail(response, 'POST /graphql');
    }
    const { data, errors } = (await response.json()) as { data?: T; errors?: { message: string; type?: string }[] };
    if (errors?.some(error => error.type === 'RATE_LIMITED')) {
      const reset = Number(response.headers.get('x-ratelimit-reset'));
      throw new RateLimited(new Date(reset > 0 ? reset * 1000 : Date.now() + 60_000));
    }
    if (!data) {
      throw new ApiError(200, `graphql: ${errors?.map(error => error.message).join('; ')}`);
    }
    return data;
  };

  const send = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(url(path), {
      method,
      headers: headers(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      return fail(response, `${method} ${path}`);
    }
    const raw = await response.text();
    return (raw ? JSON.parse(raw) : undefined) as T;
  };

  return { limits, get, pages, text, graphql, send };
};
