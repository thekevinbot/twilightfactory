import { admin } from './github.ts';

// GitHub refuses auto-merge with `error`, on pull request `id` or on every one.
const refuse = (
  token: string,
  error: { type: string; message: string },
  id?: string,
) =>
  admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 0,
      metadata: { token },
      request: {
        method: 'POST',
        urlPathPattern: '/graphql',
        headers: { Authorization: { contains: token } },
        bodyPatterns: [
          { contains: 'enablePullRequestAutoMerge' },
          ...(id ? [{ contains: `"${id}"` }] : []),
        ],
      },
      response: {
        status: 200,
        jsonBody: {
          data: null,
          errors: [error],
        },
        headers: { 'content-type': 'application/json' },
      },
    }),
  });

// GitHub refuses auto-merge on a pull request that can merge now, a clean one or an unstable one, with this error.
export const canMergeNow = (token: string, status: 'clean' | 'unstable') =>
  refuse(token, {
    type: 'UNPROCESSABLE',
    message: `Pull request Pull request is in ${status} status`,
  });

export const REFUSED = 'Resource not accessible by personal access token';
export const refuseAutoMerge = (token: string, id: string) =>
  refuse(token, { type: 'FORBIDDEN', message: REFUSED }, id);
