import type { Octokit } from '@octokit/rest';
import { type Run, runKind } from './index.js';

export interface PullRequestSummary {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  author: string;
  head: string;
  state: 'open' | 'merged' | 'closed';
}

export interface IssueSummary {
  number: number;
  title: string;
  url: string;
  labels: string[];
}

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

export interface NewIssue {
  title: string;
  body: string;
  labels?: string[];
}

export const createIssue = async (github: Octokit, repo: string, issue: NewIssue): Promise<{ number: number; id: number; url: string }> => {
  const { data } = await github.rest.issues.create({ ...split(repo), ...issue });
  return { number: data.number, id: data.id, url: data.html_url };
};

export const pullRequestLine = (pr: PullRequestSummary): string =>
  [`#${pr.number}`, pr.state, ...(pr.draft ? ['draft'] : []), JSON.stringify(pr.title), `by ${pr.author}`, `from ${pr.head}`, pr.url].join(' ');

export const issueLine = (issue: IssueSummary): string =>
  [`#${issue.number}`, JSON.stringify(issue.title), ...(issue.labels.length > 0 ? [`[${issue.labels.join(', ')}]`] : []), issue.url].join(' ');

export const runLine = (run: Run): string =>
  [runKind(run), run.status, ...(run.conclusion ? [run.conclusion] : []), run.headSha.slice(0, 7), run.createdAt, run.url].join(' ');

// Auto mode reads issues too, from its own file.
