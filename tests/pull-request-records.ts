// GitHub's answer to tf's PullRequestRecords query, which fills tf's local store of pull requests (#2694). The review
// site's system tab reads its pull requests from that store (#3390), so a fixture that shows it pull requests answers this.
// biome-ignore lint/security/noSecrets: a fixture's file name, not a secret.
export const RECORDS_OPERATION = 'graphql#PullRequestRecords';

export interface RecordPull {
  number: number;
  head: string;
  headSha: string;
  title?: string;
  body?: string | null;
  base?: string;
  draft?: boolean;
  conflicting?: boolean;
  state?: 'OPEN' | 'CLOSED' | 'MERGED';
  closes?: number[];
  updatedAt?: string;
}

export const pullRequestRecords = (repo: string, pulls: RecordPull[]) => ({
  data: {
    repository: {
      pullRequests: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: pulls.map(pull => ({
          number: pull.number,
          title: pull.title ?? '',
          body: pull.body ?? '',
          url: `https://github.com/${repo}/pull/${pull.number}`,
          author: { login: 'thekevinbot' },
          headRefName: pull.head,
          baseRefName: pull.base ?? 'main',
          headRefOid: pull.headSha,
          state: pull.state ?? 'OPEN',
          isDraft: pull.draft ?? false,
          mergeable: pull.conflicting ? 'CONFLICTING' : 'MERGEABLE',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: pull.updatedAt ?? '2026-12-01T00:00:00Z',
          mergedAt: null,
          mergeCommit: null,
          closingIssuesReferences: { nodes: (pull.closes ?? []).map(number => ({ number })) },
          comments: { nodes: [] },
          reviewThreads: { nodes: [] },
        })),
      },
    },
  },
});
