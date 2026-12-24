// Calls per kind since the last take, so tf can log what its share of the token's rate limit goes to (#1114).
export interface Calls {
  pr: number;
  issue: number;
  run: number;
  graphql: number;
  other: number;
}

const noCalls = (): Calls => ({ pr: 0, issue: 0, run: 0, graphql: 0, other: 0 });

const calls = new Map<string, Calls>();

const callKind = (url: string): keyof Calls => {
  const path = new URL(url, 'https://api.github.com').pathname;
  if (path === '/graphql') {
    return 'graphql';
  }
  const [, , , , resource] = path.split('/');
  if (path.startsWith('/repos/') && resource === 'pulls') {
    return 'pr';
  }
  if (path.startsWith('/repos/') && resource === 'issues') {
    return 'issue';
  }
  if (path.startsWith('/repos/') && resource === 'actions') {
    return 'run';
  }
  return 'other';
};

const count = (pool: string, url: string, route: string) => {
  const counts = calls.get(pool) ?? noCalls();
  counts[callKind(url)] += 1;
  calls.set(pool, counts);
  countRoute(pool, route);
};

// A 304 and a call that never got an answer cost no rate limit.
export const counted = async <T>(pool: string, url: string, route: string, sent: T | Promise<T>): Promise<T> => {
  try {
    const answer = await sent;
    count(pool, url, route);
    return answer;
  } catch (error) {
    const { status } = error as { status?: number };
    if (status !== undefined && status !== 304) {
      count(pool, url, route);
    }
    throw error;
  }
};

// Calls per route since the last take, so the log says what spends them (#2954).
const byRoute = new Map<string, Map<string, number>>();

// The route with its repository left out, as `GET /pulls/{pull_number}`.
export const routeOf = (method: string, url: string) => {
  const path = new URL(url, 'https://api.github.com').pathname.replace(/^\/repos\/[^/]+\/[^/]+(?=\/|$)/, '');
  return `${method} ${decodeURIComponent(path) || '/'}`;
};

const countRoute = (pool: string, route: string) => {
  const counts = byRoute.get(pool) ?? new Map<string, number>();
  counts.set(route, (counts.get(route) ?? 0) + 1);
  byRoute.set(pool, counts);
};

// Most calls first.
export const takePoolRoutes = (pool: string): [string, number][] => {
  const counts = byRoute.get(pool) ?? new Map<string, number>();
  byRoute.delete(pool);
  return [...counts].sort(([a, one], [b, other]) => other - one || a.localeCompare(b));
};

export const takePoolCalls = (pool: string): Calls => {
  const counts = calls.get(pool) ?? noCalls();
  calls.delete(pool);
  return counts;
};
