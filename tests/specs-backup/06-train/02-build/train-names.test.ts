/**
 * Each kind of train gets a branch and a pull request title that say what it is (#2580). Before, every train but the
 * regular one was `train-fix-<N>`, so a name with "fix" in it showed on the system tab when nothing had failed. Driven
 * through `tf run` and `tf fork` against a local origin and fixture GitHub (#2370). The file's tests share one loop,
 * reset between them (#3677).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { cli, runtimeDir } from '../../../utils/tf.ts';
import { requestLog, wiremockEnv, wiremockRequests } from '../../../utils/wiremock.ts';
import { sharedLoop } from '../../../utils-scheduled-to-be-deleted/shared-loop.ts';
import { bodyOf, buildBranch, contains, feeder, git, github, listed, pathOf, type Sent, trainRun } from '../../../utils-scheduled-to-be-deleted/train-loop.ts';

const { repos, runLoop } = sharedLoop();

// Every branch on origin but main, the regular train and the pull requests' own.
const trainBranches = (origin: string) =>
  git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/')
    .split('\n')
    .filter(branch => branch !== '' && branch !== 'main' && branch !== 'train' && !branch.startsWith('issue-'))
    .toSorted();

// The head and title of each pull request tf opened.
const opened = (sent: Sent[]) =>
  sent.flatMap(request => (request.method === 'POST' && pathOf(request) === '/pulls' ? [[bodyOf(request).head, bodyOf(request).title]] : []));

// Pull requests whose heads were committed an hour ago, so they have waited long enough to start a train (#2618).
const longWaiting = (pulls: number[]) => repos(pulls, 'train', new Date(Date.now() - 60 * 60_000));

/** The names tf gives each kind of train it starts (#2580). */
describe('Under merge = train, a train is named by what it is', () => {

  /** `tf fork <N>` gives N a train of its own, `fork-<N>` (#2447). */
  test('tf fork 15 opens fork-15, titled "Fork of #15"', async () => {
    const { origin, checkout, heads } = await repos([12, 15]);
    const fixture = github([feeder(12, heads[12] ?? ''), feeder(15, heads[15] ?? '')]);
    fixture.write('pulls.json', listed({ number: 41, ref: 'fork-15', sha: '' }));
    const { log } = await wiremockRequests();
    const env = { ...process.env, ...wiremockEnv(fixture.dir, log, 'gho_fork'), XDG_RUNTIME_DIR: runtimeDir() };
    await promisify(execFile)(cli[0], [...cli.slice(1), 'fork', '15'], { cwd: checkout, env, encoding: 'utf8' });
    expect(trainBranches(origin)).toEqual(['fork-15']);
    expect(opened(requestLog(log) as Sent[])).toEqual([['fork-15', 'Fork of #15']]);
  }, 60_000);
});
