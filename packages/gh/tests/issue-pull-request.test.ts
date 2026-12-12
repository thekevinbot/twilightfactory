/**
 * gh finds the open pull request that closes an issue from GitHub's closing references, not from its branch name (#1327).
 */
import { randomUUID } from 'node:crypto';
import * as gh from '../src/index.js';
import { expect, test } from 'vitest';
import { wiremockEnv, wiremockToken } from '../../../tests/utils/wiremock.js';

/** The issue view's PR and Diff tabs show the open pull request that closes the issue, whatever its branch (#1327). */
test('It finds the open pull request that closes the issue on a branch not named issue-N', async () => {
  const log = randomUUID();
  wiremockEnv('gh/closing-pull-request', log, 'gho_gh');
  const github = gh.client(wiremockToken(log, 'gho_gh'));
  const pr = await gh.issuePullRequest(github, 'thekevinbot/sample-repo', 4);
  expect(pr).toMatchObject({ number: 2, title: 'Add subtract', additions: 1, deletions: 0 });
});
