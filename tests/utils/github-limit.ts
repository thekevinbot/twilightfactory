// GitHub's answer to every request once the token's rate limit is spent. Added last, it wins over the others.
const rateLimited = (token: string, until: Date) => ({
  priority: 1,
  metadata: { token },
  request: {
    method: 'ANY',
    urlPattern: '/.*',
    headers: { Authorization: { contains: token } },
  },
  response: {
    status: 403,
    jsonBody: { message: 'API rate limit exceeded for user ID 1.' },
    headers: {
      'content-type': 'application/json',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(Math.floor(until.getTime() / 1000)),
    },
  },
});

// GitHub's answer to every request with a token it no longer takes. Added last, it wins over the others.
const signedOut = (token: string) => ({
  ...rateLimited(token, new Date()),
  response: {
    status: 401,
    jsonBody: { message: 'Bad credentials' },
    headers: { 'content-type': 'application/json' },
  },
});

export const refusals = (
  token: string,
  { limitedUntil, revoked }: { limitedUntil?: Date; revoked?: boolean },
) => [
  ...(limitedUntil ? [rateLimited(token, limitedUntil)] : []),
  ...(revoked ? [signedOut(token)] : []),
];
