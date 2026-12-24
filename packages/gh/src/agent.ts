import { stripVTControlCharacters } from 'node:util';
import type { Octokit } from '@octokit/rest';

// What tf's subagents ask of GitHub, so their calls go through tf's pooled client rather than the gh CLI.

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};
const TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z /;
// A failed test run can log far more than a model should read; its end holds the summary.
const LOG_LINES = 400;

export const failedSection = (log: string, step: string, limit = LOG_LINES) => {
  const lines = log.split('\n').map(line => stripVTControlCharacters(line.replace(TIMESTAMP, '')));
  const start = Math.max(0, lines.indexOf(`##[group]${step}`));
  return lines.slice(start).slice(-limit).join('\n');
};

export interface NewPullRequest {
  head: string;
  base: string;
  title: string;
  body: string;
}

export const openPullRequest = async (github: Octokit, repo: string, pr: NewPullRequest): Promise<{ number: number; url: string; nodeId: string }> => {
  const { data } = await github.rest.pulls.create({ ...split(repo), ...pr });
  return { number: data.number, url: data.html_url, nodeId: data.node_id };
};

export const updatePullRequestBody = async (github: Octokit, repo: string, number: number, body: string) => {
  await github.rest.pulls.update({ ...split(repo), pull_number: number, body });
};
