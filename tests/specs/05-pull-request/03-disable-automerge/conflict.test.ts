/**
 * tf turns auto-merge off on a pull request that conflicts with main, before anything works on it, so a half-done fix
 * of the conflict can't land (#915, #1198). Each spec runs `tf run` on a checkout whose open pull requests and their
 * merge states sit in a seeded store, as gh's sync writes them, and reads the mutations tf sent GitHub (#2370, #3396).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

interface Pull {
  number: number;
  head?: string;
  sha: string;
  autoMerge: boolean;
  // Each pull request's mergeable state for its head, and the head a merge state was last read for.
  mergeable: 'conflicting' | 'unknown';
  readFor?: string;
}

const waitFor = async <T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms = 800,
) => {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
    value = await read();
  }
  return value;
};

const loopWith = async (
  pulls: Pull[],
  prepare: (cwd: string) => void = () => undefined,
) => {
  const { cwd, sha, github, seed, starts } = tf();
  prepare(cwd);
  await seed({
    'runs/1.json': mainRun(1, sha),
    ...Object.fromEntries(
      pulls.map(pull => [
        `pull-requests/${pull.number}.json`,
        openPull(repo, pull.number, pull.head ?? `b${pull.number}`, pull.sha, {
          autoMerge: pull.autoMerge,
          mergeable: pull.mergeable,
        }),
      ]),
    ),
    'merge-states.json': {
      pullRequests: pulls.map(pull => ({
        number: pull.number,
        head: pull.readFor ?? pull.sha,
        mergeable: 'CONFLICTING',
        mergeStateStatus: 'DIRTY',
      })),
    },
  });
  const mutations = async () =>
    (await github.requests())
      .filter(
        ({ absoluteUrl, body }) =>
          absoluteUrl.endsWith('/graphql') &&
          /^\s*mutation\b/.test(JSON.parse(body).query),
      )
      .map(({ body }) => {
        const { query, variables } = JSON.parse(body);
        return `${/\{\s*(?<field>\w+)\(/.exec(query)?.groups?.field} ${variables.pullRequestId}`;
      });
  // What tf asked GitHub for, rather than told it.
  const reads = async () =>
    (await github.requests()).filter(
      ({ method, absoluteUrl, body }) =>
        method === 'GET' ||
        (absoluteUrl.endsWith('/graphql') &&
          !/^\s*mutation\b/.test(JSON.parse(body).query)),
    );
  return { starts, mutations, reads };
};

/** tf turning auto-merge off on a pull request that conflicts with main (#915, #1198, #2372). */
describe('Auto-merge off on a conflict', () => {
  /**
   * #33 has auto-merge on and conflicts. tf turns auto-merge off, and never turns it back on while the conflict stands.
   * It knows of the conflict from the sync's copy and asks GitHub for nothing: a read per open pull request on each look
   * once spent the rate limit (#1139, #3400).
   */
  test('It turns auto-merge off on a pull request that conflicts with main', async () => {
    const { mutations, reads } = await loopWith([
      { number: 33, sha: 'h33', autoMerge: true, mergeable: 'conflicting' },
    ]);
    const sent = await waitFor(mutations, found => found.length > 0);
    expect(sent[0]).toBe('disablePullRequestAutoMerge PR_33');
    expect(sent.filter(mutation => mutation.startsWith('enable'))).toEqual([]);
    expect(await reads()).toEqual([]);
  });

  /**
   * A merge state read for a pull request's old head says nothing about its new one. After an agent's merge of main is
   * pushed, tf's copy can still say it conflicts until the next read, and tf started a second conflict agent on it
   * (#3572). #1 conflicts at its head; #2 was read as conflicting for a head it no longer has, so tf leaves it alone.
   */
  test('A pull request read as conflicting for an older head does not count as conflicting', async () => {
    const { mutations } = await loopWith([
      { number: 1, sha: 'one', autoMerge: true, mergeable: 'conflicting' },
      {
        number: 2,
        sha: 'merged-main',
        readFor: 'before-merge',
        autoMerge: true,
        mergeable: 'unknown',
      },
    ]);
    const sent = await waitFor(mutations, found =>
      found.includes('disablePullRequestAutoMerge PR_1'),
    );
    expect(sent).toContain('disablePullRequestAutoMerge PR_1');
    expect(sent.filter(mutation => mutation.endsWith(' PR_2'))).toEqual([]);
  });

  /**
   * An issue and its pull request share `.worktrees/issue-<N>`, and one agent at a time works there (#1489, #1537). #40
   * conflicts with auto-merge off, so it would start an agent to merge main in; with the issue's agent working in its
   * worktree, it waits.
   */
  test('A conflicted pull request starts no agent while its issue agent works in the worktree', async () => {
    const { starts, mutations } = await loopWith(
      [
        {
          number: 40,
          head: 'issue-12',
          sha: 'h40',
          autoMerge: false,
          mergeable: 'conflicting',
        },
        {
          number: 41,
          head: 'issue-13',
          sha: 'h41',
          autoMerge: false,
          mergeable: 'conflicting',
        },
      ],
      cwd => {
        execFileSync(
          'git',
          [
            'worktree',
            'add',
            '-q',
            path.join('.worktrees', 'issue-13'),
            '-b',
            'issue-13',
          ],
          { cwd },
        );
        execFileSync(
          'git',
          [
            'worktree',
            'add',
            '-q',
            path.join('.worktrees', 'issue-12'),
            '-b',
            'issue-12',
          ],
          { cwd },
        );
        const file = path.join(
          cwd,
          '.worktrees',
          'issue-12',
          '.state',
          'agent',
          'agent.json',
        );
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(
          file,
          JSON.stringify({ state: 'working', pid: process.pid, tries: 1 }),
        );
      },
    );
    // #41 conflicts with no agent beside it, so its start shows the pass that would have started #40.
    await waitFor(
      async () => starts(),
      started => started.length > 0,
    );
    expect(starts().map(({ kind, number }) => `${kind} #${number}`)).toEqual([
      'pr #41',
    ]);
    expect(await mutations()).toEqual([]);
  });
});
