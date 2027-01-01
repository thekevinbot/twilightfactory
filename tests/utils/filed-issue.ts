import { vi } from 'vitest';
import { admin } from './github.ts';
import { timeLeft } from './until.ts';

interface Claude {
  sha: string;
  github: { token: string; requests: () => Promise<{ body: string }[]> };
}

const answer = (
  token: string,
  request: Record<string, unknown>,
  jsonBody: unknown,
) => ({
  // Before the idle repository's own answer.
  priority: 1,
  metadata: { token },
  request: { ...request, headers: { Authorization: { contains: token } } },
  response: {
    status: 200,
    jsonBody,
    headers: { 'content-type': 'application/json' },
  },
});

// For a hook: someone files an issue on GitHub while tf runs. It returns once tf has asked GitHub for it, up to the five
// seconds between two reads.
export const fileOnGitHub = async (
  { sha, github: { token, requests } }: Claude,
  repo: string,
  number: number,
  title: string,
) => {
  const at = new Date().toISOString();
  const asked = `n${number}: issueOrPullRequest`;
  await admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        answer(token, { method: 'GET', urlPath: `/repos/${repo}/issues` }, [
          { number, title, state: 'open', updated_at: at },
        ]),
        answer(
          token,
          {
            method: 'POST',
            urlPath: '/graphql',
            bodyPatterns: [{ contains: asked }],
          },
          {
            data: {
              repository: {
                [`n${number}`]: {
                  kind: 'Issue',
                  databaseId: number,
                  number,
                  title,
                  body: '',
                  state: 'OPEN',
                  stateReason: null,
                  url: `https://github.com/${repo}/issues/${number}`,
                  createdAt: at,
                  updatedAt: at,
                  closedAt: null,
                  author: { kind: 'User', login: 'thekevinscott' },
                  labels: { nodes: [] },
                  parent: null,
                  blockedBy: { nodes: [] },
                  comments: { nodes: [] },
                },
                open: { nodes: [] },
                defaultBranchRef: { name: 'main', target: { oid: sha } },
              },
            },
          },
        ),
      ],
    }),
  });
  await vi.waitFor(
    async () => {
      if ((await requests()).every(({ body }) => !body.includes(asked))) {
        throw new Error(`tf has not read #${number} from GitHub`);
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );
};
