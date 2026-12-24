import type { Octokit } from '@octokit/rest';

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

export interface FixPullRequest {
  number: number;
  branch: string;
  headSha: string;
  merged: boolean;
}

export interface IssuePullRequest extends FixPullRequest {
  draft: boolean;
  url: string;
  closed: boolean;
}

// Comments first, so the pull request says why it closed.
export const closePullRequest = async (github: Octokit, repo: string, number: number, body?: string): Promise<void> => {
  if (body !== undefined) {
    await github.rest.issues.createComment({ ...split(repo), issue_number: number, body });
  }
  await github.rest.pulls.update({ ...split(repo), pull_number: number, state: 'closed' });
};
