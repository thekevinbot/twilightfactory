import * as gh from 'twilight-gh';
import { database } from './dirsql.js';

// The open bug for the test, and its body and comments, from the sync's copy.
const openBug = async (cwd: string, test: string) => {
  const db = database(cwd);
  await db.ready;
  const [bug] = await db.query("SELECT number, body FROM issues WHERE state = 'open' AND title = ?", [gh.flakyBugTitle(test)]);
  if (!bug) {
    return;
  }
  const comments = await db.query('SELECT body FROM issue_comments WHERE issue = ?', [bug.number]);
  return { number: Number(bug.number), texts: [bug.body, ...comments.map(({ body }) => body)].map(String) };
};

// A train retries a failed spec (#3532), so tf files a bug for each test a train's run passed only on a retry (#3541).
// Decided on the runs' changes, outside any state machine, as yield-runs is.
export const fileFlakyBugs = (
  events: Pick<gh.GH, 'on'>,
  github: ReturnType<typeof gh.client>,
  repo: string,
  cwd: string,
  onError: (error: unknown) => void,
) => {
  let queue = Promise.resolve();
  return events.on('runs.run', ({ data: run }) => {
    if (run.workflow !== gh.TRAIN_WORKFLOW || !gh.isTrainBranch(run.branch)) {
      return;
    }
    const found = (run.jobs ?? []).flatMap(job =>
      (job.flaky ?? []).map(({ test, message }) => ({ test, message, runUrl: run.url, jobUrl: `${run.url}/job/${job.id}` })),
    );
    for (const flaky of found) {
      queue = queue.then(async () => gh.fileFlakyTest(github, repo, flaky, await openBug(cwd, flaky.test))).catch(onError);
    }
  });
};
