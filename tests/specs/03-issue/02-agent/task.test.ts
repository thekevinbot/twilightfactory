/**
 * An issue's agent has no GitHub access, so its task carries the issue, its comments and what was said on pull requests
 * for it that closed unmerged (#1115). tf builds that task from the sync's store, never from GitHub (#3396). Each spec runs
 * `tf run` with a seeded store and a GitHub that answers nothing, and reads the task with `tf prompt`.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import {
  openPull,
  startTrain,
  trainStore,
  warmTrain,
} from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

// `tf prompt` once the loop's socket answers; it refuses until then.
const prompt = async (
  cwd: string,
  env: Record<string, string>,
  deadline = Date.now() + 800,
): Promise<string> => {
  try {
    return (
      await promisify(execFile)('tf', ['prompt', 'issue', '12'], {
        cwd,
        env: { ...process.env, ...env },
      })
    ).stdout;
  } catch (error) {
    if (!String(error).includes('did not answer') || Date.now() > deadline) {
      throw error;
    }
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
    return prompt(cwd, env, deadline);
  }
};

const comment = (id: number, body: string, createdAt: string) => ({
  id,
  author: 'thekevinscott',
  body,
  url: `https://github.com/${repo}/issues/12#issuecomment-${id}`,
  createdAt,
});

/** What an issue agent's task holds. */
describe("An issue agent's task", () => {
  /**
   * Issue #12 has a body, two comments and an unmerged closed pull request #40 with a comment of Kevin's. The task holds
   * the title, the body, both comments oldest first, and #40's comment, all from the store.
   */
  test('It holds the issue, its comments and a rejected pull request’s comment from the store', async () => {
    const checkout = await trainCheckout(repo, []);
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': {
        number: 12,
        title: 'Make the widget blue',
        body: 'The widget should be blue.',
        state: 'open',
        labels: [],
        author: 'thekevinscott',
        url: `https://github.com/${repo}/issues/12`,
        createdAt: '2026-12-14T00:00:00Z',
        comments: [
          comment(502, 'Navy, not sky.', '2026-12-14T02:00:00Z'),
          comment(501, 'Any blue will do.', '2026-12-14T01:00:00Z'),
        ],
      },
      'pull-requests/40.json': openPull(repo, 40, 'issue-12', 'a'.repeat(40), {
        state: 'closed',
        fixes: [12],
        comments: [
          {
            id: 700,
            kind: 'comment',
            author: 'thekevinscott',
            body: 'This made it green.',
            url: `https://github.com/${repo}/pull/40#issuecomment-700`,
            createdAt: '2026-12-14T03:00:00Z',
          },
        ],
      }),
    });
    const stdout = await prompt(checkout.cwd, loop.env);
    expect(stdout).toContain('Work on issue #12: Make the widget blue');
    expect(stdout).toContain('The widget should be blue.');
    expect(stdout.indexOf('Any blue will do.')).toBeGreaterThan(-1);
    expect(stdout.indexOf('Navy, not sky.')).toBeGreaterThan(
      stdout.indexOf('Any blue will do.'),
    );
    expect(stdout).toContain(`https://github.com/${repo}/pull/40`);
    expect(stdout).toContain('This made it green.');
  });
});
