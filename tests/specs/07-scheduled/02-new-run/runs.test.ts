/**
 * A scheduled agent that asks for runs gets the last train runs, their jobs and job logs in its worktree, so the speed
 * agent reads timings without touching GitHub (#1564, #2539). They come from the sync's copy of GitHub (#3393, #3396):
 * tf reads no runs, jobs or logs itself.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainRun, trainStore } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

const job = (id: number, name: string) => ({
  id,
  name,
  status: 'completed',
  conclusion: 'success',
  startedAt: '2026-12-14T00:00:00Z',
  completedAt: '2026-12-14T00:04:00Z',
});

/** tests-speed asks for the last two train runs; the store holds three, one of them on a feeder's branch. */
describe('A new run of an agent that asks for train runs', () => {
  /** runs.json lists the newest trains' runs, with a jobs.json and a log per job beside each. */
  test('It gets the newest train runs, their jobs and logs from the store', async () => {
    const checkout = await trainCheckout(repo, []);
    mkdirSync(path.join(checkout.cwd, 'agents', 'tests-speed'), {
      recursive: true,
    });
    writeFileSync(
      path.join(checkout.cwd, 'agents', 'tests-speed', 'agent.json'),
      JSON.stringify({
        name: 'tests-speed',
        label: 'speed',
        cron: '0 0 1 1 *',
        runs: 2,
        trains: true,
      }),
    );
    writeFileSync(
      path.join(checkout.cwd, 'agents', 'tests-speed', 'system.md'),
      'The speed agent.\n',
    );
    git(checkout.cwd, 'add', 'agents');
    git(checkout.cwd, 'commit', '-q', '-m', 'agents');
    git(checkout.cwd, 'push', '-q', 'origin', 'HEAD:main');
    git(checkout.cwd, 'fetch', '-q', 'origin');
    await startTrain(checkout, {
      ...trainStore(checkout, []),
      'runs/5.json': trainRun(repo, 5, 'train', 'a5', {
        jobs: [job(50, 'tests')],
      }),
      'runs/6.json': trainRun(repo, 6, 'fix-widget', 'a6', {
        jobs: [job(60, 'tests')],
      }),
      'runs/7.json': trainRun(repo, 7, 'split-3-a', 'a7', {
        jobs: [job(70, 'tests')],
      }),
      'job-logs/50.log': 'train 5 log',
      'job-logs/70.log': 'tf start-up in ms: first status 300',
    });
    const runs = path.join(
      checkout.cwd,
      '.worktrees',
      'agent-tests-speed',
      '.state',
      'runs',
    );
    await waitFor(() => existsSync(path.join(runs, 'runs.json')), 800);
    const read = (file: string) => readFileSync(path.join(runs, file), 'utf8');
    expect(JSON.parse(read('runs.json'))).toMatchObject([
      { id: 7, headSha: 'a7', headBranch: 'split-3-a', conclusion: 'success' },
      { id: 5, headSha: 'a5', headBranch: 'train' },
    ]);
    expect(JSON.parse(read('7/jobs.json'))).toMatchObject([
      {
        id: 70,
        name: 'tests',
        startedAt: '2026-12-14T00:00:00Z',
        completedAt: '2026-12-14T00:04:00Z',
      },
    ]);
    expect(read('7/70.log')).toContain('tf start-up in ms:');
    expect(read('5/50.log')).toBe('train 5 log');
  });
});
