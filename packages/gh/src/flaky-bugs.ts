import type { Octokit } from '@octokit/rest';

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

export interface FlakyTest {
  test: string;
  message: string;
  runUrl: string;
  jobUrl: string;
}

export const flakyBugTitle = (test: string) => `Flaky test: ${test}`;

const occurrence = ({ message, runUrl, jobUrl }: FlakyTest) => [`Run: ${runUrl}`, `Job: ${jobUrl}`, '', '```', message, '```'].join('\n');

// One open bug per test: a later flake adds to it (#3541). The job's link says whether this run is on it already, so
// a restarted tf that sees the run again adds nothing. `bug` is the open bug and the texts on it, as the caller read them.
export const fileFlakyTest = async (github: Octokit, repo: string, flaky: FlakyTest, bug?: { number: number; texts: string[] }): Promise<void> => {
  if (!bug) {
    const body = [`\`${flaky.test}\` failed and then passed on a retry in a train.`, '', occurrence(flaky)].join('\n');
    await github.rest.issues.create({ ...split(repo), title: flakyBugTitle(flaky.test), body });
    return;
  }
  if (bug.texts.some(text => text.includes(flaky.jobUrl))) {
    return;
  }
  await github.rest.issues.createComment({
    ...split(repo),
    issue_number: bug.number,
    body: ['Failed and then passed on a retry again.', '', occurrence(flaky)].join('\n'),
  });
};
