/**
 * A culprit's agent gets its failed train run's job logs in its worktree (#1721), read from the sync's copy of GitHub
 * (#3396): tf downloads no log itself.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import {
  feeder,
  startTrain,
  trainRun,
  trainStore,
} from '../../../utils/train.ts';
import { git, pushTrain, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';

const LOG = [
  '2026-12-14T10:00:00.0000000Z ##[group]Set up job',
  '2026-12-14T10:00:01.0000000Z setting up',
  '2026-12-14T10:00:02.0000000Z ##[group]Run tests',
  '2026-12-14T10:00:03.0000000Z FAIL tests/specs/widget.test.ts > It renders',
  '2026-12-14T10:00:04.0000000Z AssertionError: expected 1 to be 2',
].join('\n');

/** The parsed failures can miss some, so the agent reads each failed job's whole log from its failed step on. */
describe("A culprit's failed run log", () => {
  /** The log comes from the store's job log, with GitHub answering no reads. */
  test("It writes the failed job's log from its failed step on into the culprit's worktree", async () => {
    const checkout = await trainCheckout(repo, [12]);
    git(
      checkout.cwd,
      'push',
      '-q',
      'origin',
      `${checkout.heads.get(12)}:refs/heads/issue-12`,
    );
    const sha = pushTrain(checkout.cwd, checkout.main, checkout.heads);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, [
        feeder(checkout, 12),
        { number: 40, head: 'train', sha },
      ]),
      'runs/9.json': trainRun(repo, 9, 'train', sha, {
        status: 'completed',
        conclusion: 'failure',
        jobs: [
          {
            id: 501,
            name: 'tests',
            status: 'completed',
            conclusion: 'failure',
            step: 'Run tests',
          },
        ],
      }),
      'job-logs/501.log': LOG,
    });
    const deadline = Date.now() + 800;
    while (
      loop.starts().every(({ number }) => number !== 12) &&
      Date.now() < deadline
    ) {
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
    }
    const { stdout } = await promisify(execFile)('tf', ['prompt', 'pr', '12'], {
      cwd: checkout.cwd,
      env: { ...process.env, ...loop.env },
    });
    expect(stdout).toContain('.state/pr/failed-run.log');
    const log = readFileSync(
      path.join(
        checkout.cwd,
        '.worktrees',
        'issue-12',
        '.state',
        'pr',
        'failed-run.log',
      ),
      'utf8',
    );
    expect(log).toContain('AssertionError: expected 1 to be 2');
    expect(log).not.toContain('setting up');
  });
});
