import { admin } from './github.ts';

// GitHub refuses auto-merge on a pull request that can merge now, a clean one or an unstable one, with this error.
export const canMergeNow = (token: string, status: 'clean' | 'unstable') =>
  admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 0,
      metadata: { token },
      request: {
        method: 'POST',
        urlPathPattern: '/graphql',
        headers: { Authorization: { contains: token } },
        bodyPatterns: [{ contains: 'enablePullRequestAutoMerge' }],
      },
      response: {
        status: 200,
        jsonBody: {
          data: null,
          errors: [
            {
              type: 'UNPROCESSABLE',
              message: `Pull request Pull request is in ${status} status`,
            },
          ],
        },
        headers: { 'content-type': 'application/json' },
      },
    }),
  });
