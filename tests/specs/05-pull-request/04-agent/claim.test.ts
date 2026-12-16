/**
 * Claiming an issue again whose agent finished must start a new agent, and only a change on the target does that: a
 * comment is one (#1164). With no complete label, the agent's state file says it finished (#1463). When that agent
 * delivered to a pull request still open, the comment goes on the pull request, so its agent restarts (#1668). tf finds
 * that pull request in the sync's copy of GitHub, never a read of its own (#3388, #3396). Driven through `tf claim`, which
 * asks the running loop (#1474).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { idleGitHub } from '../../../utils/github.ts';
import { runLoop } from '../../../utils/loop.ts';
import { checkout } from '../../../utils/repo.ts';
import { seedStore } from '../../../utils/store.ts';
import { openPull } from '../../../utils/train.ts';

const repo = 'acme/widgets';

// `tf claim 12` in a checkout whose issue-12 agent left `state`, with open pull request #40 fixing #12 in the store. The
// comments tf posted, as `<number>: <body>`, and every GitHub read it made.
const claimWith = async (state: object) => {
  const { cwd, sha } = await checkout(repo);
  const file = path.join(
    cwd,
    '.worktrees',
    'issue-12',
    '.state',
    'agent',
    'agent.json',
  );
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state));
  await seedStore(cwd, {
    'pull-requests/40.json': openPull(repo, 40, 'issue-12', sha, {
      fixes: [12],
    }),
  });
  const github = await idleGitHub(repo, sha);
  const loop = await runLoop(cwd, github.env);
  // A loop just started answers once its socket is up.
  const claim = async (ms: number): Promise<void> => {
    try {
      await promisify(execFile)('tf', ['claim', '12'], {
        cwd,
        env: { ...process.env, ...github.env, ...loop.env },
      });
    } catch (error) {
      if (ms <= 0) {
        throw error;
      }
      await new Promise(resolve => {
        setTimeout(resolve, 25);
      });
      return claim(ms - 25);
    }
  };
  try {
    await claim(600);
    const requests = await github.requests();
    return {
      comments: requests
        .filter(
          ({ method, absoluteUrl }) =>
            method === 'POST' && /\/issues\/\d+\/comments$/.test(absoluteUrl),
        )
        .map(
          ({ absoluteUrl, body }) =>
            `${absoluteUrl.replace(/.*\/issues\/(?<number>\d+)\/comments$/, '$<number>')}: ${JSON.parse(String(body)).body}`,
        ),
      reads: requests
        .filter(({ method }) => method === 'GET')
        .map(({ absoluteUrl }) => absoluteUrl),
    };
  } finally {
    loop.stop();
    await github.stop();
  }
};

/** `tf claim` on an issue whose agent delivered to a pull request still open. */
describe('Claiming an issue with an open pull request', () => {
  /** The comment lands on pull request #40 rather than the issue, without tf's marker, so the pull request's agent restarts. */
  test('It comments on the open pull request when the agent is done, found from the store alone', async () => {
    const { comments, reads } = await claimWith({
      state: 'complete',
      tries: 1,
    });
    expect(comments).toEqual([
      '40: Claimed again: tf starts a new agent on this pull request.',
    ]);
    expect(reads).toEqual([]);
  });

  /** A working agent needs no nudge, so claiming posts nothing. */
  test('It posts nothing when the agent is working', async () => {
    const { comments } = await claimWith({ state: 'working', tries: 1 });
    expect(comments).toEqual([]);
  });
});
