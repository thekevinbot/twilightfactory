interface Limit {
  limit: number;
  remaining: number;
  reset: number;
}

// What GitHub last said is left of each of its rate limits; REST and GraphQL count apart.
export const room = () => {
  const limits = new Map<string, Limit>();
  return {
    note: ({ headers }: Response) => {
      const [limit, remaining, reset] = ['limit', 'remaining', 'reset'].map(name => Number(headers.get(`x-ratelimit-${name}`)));
      if (limit && remaining !== undefined && reset) {
        limits.set(headers.get('x-ratelimit-resource') ?? 'core', { limit, remaining, reset });
      }
    },
    // Whether at least half of every limit is left.
    half: () => [...limits.values()].every(({ limit, remaining, reset }) => remaining * 2 >= limit || reset * 1000 < Date.now()),
  };
};
