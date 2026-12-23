/**
 * Re-claiming an issue whose agent finished must start a new agent. Only a change on the target does that, and a comment
 * is one (#1164). With no complete label, the agent's state file says it finished (#1463). An agent the pane's `a` key
 * already started needs no comment: a "Claimed again" there started a second agent once the first finished (#1250).
 * Driven through `tf claim`, which asks the running loop (#1474, #2370).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { takeWarm, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo, { merge: 'main' });

// `tf claim 12 ...flags` in a checkout whose issue-12 agent left `state`. Every write tf made to GitHub, by path.
const claimWith = async (state: object | undefined, ...flags: string[]) => {
  const { cwd } = await trainCheckout(repo, []);
  const warm = takeWarm(cwd, () => true);
  if (!warm) {
    throw new Error('no loop is waiting in the checkout');
  }
  const { github, loop } = warm;
  if (state) {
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
  }
  // A loop just started answers once its socket is up.
  const claim = async (ms: number): Promise<void> => {
    try {
      await promisify(execFile)('tf', ['claim', '12', ...flags], {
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
  await claim(600);
  const comments = (await github.requests())
    .filter(
      ({ method, absoluteUrl }) =>
        method === 'POST' && absoluteUrl.endsWith('/comments'),
    )
    .map(({ body }) => String(JSON.parse(body).body));
  return {
    writes: (await github.writes()).map(write =>
      write.replace(/^(?<method>\S+) https?:\/\/[^/]+/, '$<method> '),
    ),
    comments,
  };
};

const LABEL = `POST /repos/${repo}/issues/12/labels`;

/** `tf claim` on issue #12, as a person or the pane runs it. */
describe('Claiming an issue', () => {
  /** With no state file, nothing needs restarting, so claiming only adds the label. */
  test('Claiming an issue no agent has worked on adds claim and posts no comment', async () => {
    expect((await claimWith(undefined)).writes).toEqual([LABEL]);
  });

  /** An agent still working needs no restart either. */
  test('Claiming an issue whose agent still works adds claim and posts no comment', async () => {
    expect((await claimWith({ state: 'working', tries: 1 })).writes).toEqual([
      LABEL,
    ]);
  });

  /**
   * A finished agent on the issue gets a comment there, the change that starts a new one (#1164). It carries no tf
   * marker: tf counts a comment with its own marker as no change on the target.
   */
  test('Claiming an issue whose agent finished comments on the issue', async () => {
    const { writes, comments } = await claimWith({
      state: 'complete',
      tries: 1,
      finished: true,
    });
    expect(writes).toEqual([LABEL, `POST /repos/${repo}/issues/12/comments`]);
    expect(comments[0]).not.toContain('<!-- tf:');
  });

  /** With the agent already started by the pane, claiming only adds the `claim` label (#1250, #1463). */
  test('Claiming an issue whose agent the pane already started posts no comment and touches no label but claim', async () => {
    const { writes } = await claimWith(
      { state: 'complete', tries: 1, finished: true },
      '--started',
    );
    expect(writes).toEqual([LABEL]);
  });
});
