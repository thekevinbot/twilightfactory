/**
 * A pull request agent that ends with commits is pushed when its state file says so, not on the next loop tick (#1186).
 * Pull request #40 conflicts in the sync's store, with a tick a minute apart, against a bare origin on disk (#3396).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { commit, finished, WAIT_MS } from '../../../utils/delivery.ts';
import { warmTrain } from '../../../utils/train.ts';
import { git } from '../../../utils/train-git.ts';
import { until } from '../../../utils/until.ts';

const refreshMs = 60_000;
warmTrain('acme/widgets', { merge: 'main', refreshMs });

const BRANCH = 'issue-12';

/** A pull request agent's end, seen as it happens. */
describe('A pull request agent that ends', () => {
  /** Marking the state file complete is enough for the commit to reach origin within moments, so a fix doesn't sit for a minute. */
  test('with commits is pushed without waiting for the next tick', async () => {
    let pushed = '';
    const { origin, dir, loop, stateFile } = await finished({
      agent: 'pull',
      // As the worktree's creation leaves it, so the first tick starts the agent.
      state: { state: 'not-started', tries: 0 },
      commits: worktree => {
        git(worktree, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
        pushed = git(worktree, 'rev-parse', 'HEAD');
      },
      open: () => pushed,
      pull: { mergeable: 'conflicting' },
      store: sha => ({
        'merge-states.json': {
          pullRequests: [
            {
              number: 40,
              head: sha,
              mergeable: 'CONFLICTING',
              mergeStateStatus: 'DIRTY',
            },
          ],
        },
      }),
      refreshMs,
    });
    // The tick that started the agent prints this once it watches for the agent's end (#3681, #3764).
    const sinceStart = () =>
      loop.output().slice(loop.output().indexOf('agent: start'));
    expect(
      await until(
        () => /^watching: agent end of pull request #40$/m.test(sinceStart()),
        WAIT_MS,
      ),
    ).toBe(true);
    const head = commit(
      dir,
      'resolve.txt',
      'resolved\n',
      'Resolve the conflict',
    );
    writeFileSync(
      stateFile,
      JSON.stringify({
        ...JSON.parse(readFileSync(stateFile, 'utf8')),
        state: 'complete',
      }),
    );
    expect(
      await until(() => git(origin, 'rev-parse', BRANCH) === head, WAIT_MS),
    ).toBe(true);
  });
});
