import type { Octokit } from '@octokit/rest';

export interface PullRequest {
  number: number;
  nodeId: string;
  title: string;
  url: string;
  draft: boolean;
  author: string;
  head: string;
  base: string;
}

export interface ClosedPullRequest extends PullRequest {
  merged: boolean;
}

export interface ReviewedPullRequest extends PullRequest {
  review: { id: number; state: string; author: string };
}

export interface CheckedPullRequest extends PullRequest {
  checkSuite: { id: number; conclusion: string | null; headSha: string };
}

const enableAutoMergeMutation = `
mutation EnableAutoMerge($pullRequestId: ID!, $mergeMethod: PullRequestMergeMethod!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId, mergeMethod: $mergeMethod }) {
    pullRequest { number }
  }
}`;

const mergeMutation = `
mutation MergePullRequest($pullRequestId: ID!, $mergeMethod: PullRequestMergeMethod!) {
  mergePullRequest(input: { pullRequestId: $pullRequestId, mergeMethod: $mergeMethod }) {
    pullRequest { number }
  }
}`;

export type AutoMerge = 'enabled' | 'draft' | 'already-enabled' | 'merged';

// GitHub refuses auto-merge on drafts, so a draft is skipped rather than sent.
// It also refuses a pull request that can merge now ("clean status", or "unstable status" with optional checks failing),
// so that one is merged, as `gh pr merge --auto` does (#1375).
export const enableAutoMerge = async (github: Octokit, { nodeId, draft }: Pick<PullRequest, 'nodeId' | 'draft'>): Promise<AutoMerge> => {
  if (draft) {
    return 'draft';
  }
  const variables = { pullRequestId: nodeId, mergeMethod: 'MERGE' };
  try {
    await github.graphql(enableAutoMergeMutation, variables);
    return 'enabled';
  } catch (error) {
    const { message } = error as Error;
    if (/already/i.test(message)) {
      return 'already-enabled';
    }
    if (!/(?:clean|unstable) status/i.test(message)) {
      throw error;
    }
  }
  await github.graphql(mergeMutation, variables);
  return 'merged';
};

const disableAutoMergeMutation = `
mutation DisableAutoMerge($pullRequestId: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId }) {
    pullRequest { number }
  }
}`;

export const disableAutoMerge = async (github: Octokit, { nodeId }: Pick<PullRequest, 'nodeId'>) => {
  await github.graphql(disableAutoMergeMutation, { pullRequestId: nodeId });
};

export interface ConflictedPullRequest extends PullRequest {
  headSha: string;
}
