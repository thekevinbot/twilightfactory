import * as gh from 'twilight-gh';
import { storedOpenPulls } from './pull-request-files.js';

type GitHub = ReturnType<typeof gh.client>;

// One open PR per issue: the newest ready one stays, as it is the one tf follows. A draft goes ready on the next tick, so tf leaves it until then.
// One read of the open list for every issue, so an idle refresh costs nothing (#1377).
export const closeSuperseded = async (cwd: string, github: GitHub, repo: string, issues: number[]) => {
  if (issues.length === 0) {
    return;
  }
  const open = (await storedOpenPulls(cwd)).filter(pr => !pr.draft);
  for (const issue of issues) {
    const [kept, ...older] = open.filter(pr => pr.closes.includes(issue));
    for (const pr of older) {
      await gh.closePullRequest(
        github,
        repo,
        pr.number,
        `tf keeps one open pull request per issue: #${kept?.number} is the newer one that fixes #${issue}, so this one closes.`,
      );
    }
  }
};
