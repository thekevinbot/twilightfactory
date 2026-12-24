interface Limit {
  limit: number;
  remaining: number;
  reset: number;
  // Calls since the cycle began. A 304 costs none.
  spent: number;
}

const NOT_MODIFIED = 304;

// What GitHub last said is left of each of its rate limits; REST and GraphQL count apart.
export const room = () => {
  const limits = new Map<string, Limit>();
  const current = () => [...limits.values()].filter(({ reset }) => reset * 1000 > Date.now());
  // Under a fifth left (#409).
  const short = () => current().filter(({ limit, remaining }) => remaining < limit / 5);
  return {
    note: ({ headers, status }: Response) => {
      const [limit, remaining, reset] = ['limit', 'remaining', 'reset'].map(name => Number(headers.get(`x-ratelimit-${name}`)));
      if (limit && remaining !== undefined && reset) {
        const resource = headers.get('x-ratelimit-resource') ?? 'core';
        const spent = (limits.get(resource)?.spent ?? 0) + (status === NOT_MODIFIED ? 0 : 1);
        limits.set(resource, { limit, remaining, reset, spent });
      }
    },
    begin: () => {
      for (const limit of limits.values()) {
        limit.spent = 0;
      }
    },
    // Whether at least half of every limit is left.
    half: () => current().every(({ limit, remaining }) => remaining * 2 >= limit),
    short: () => short().length > 0,
    // How long cycles like the last one must be apart for the calls left to last until the reset.
    spacing: () => short().reduce((most, { remaining, reset, spent }) => Math.max(most, ((reset * 1000 - Date.now()) * spent) / Math.max(1, remaining)), 0),
  };
};
