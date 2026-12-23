// GitHub's answer to every request once the token's rate limit is spent. Added last, it wins over the others.
export const rateLimited = (token: string, until: Date) => ({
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
