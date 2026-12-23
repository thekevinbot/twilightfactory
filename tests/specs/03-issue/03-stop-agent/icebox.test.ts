/**
 * An issue labeled icebox gets no agent, and one already working on it is stopped, its worktree kept, so it starts again
 * once the label goes (#1463, #1829). tf asks its mod to stop the subagent by name, `issue #N` (#805). The spec reads the
 * request from `tf run`'s output (#2370) with issue #12 in the sync's store (#3396).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { startTrain, trainStore, warmTrain } from '../../../utils/train.ts';
import { git, trainCheckout } from '../../../utils/train-git.ts';

const repo = 'acme/widgets';
warmTrain(repo);

const waitFor = async (done: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise(resolve => {
      setTimeout(resolve, 25);
    });
  }
};

/** Issue #12 is iceboxed while its agent works in `.worktrees/issue-12`. */
describe('An iceboxed issue with a working agent', () => {
  /** tf asks the mod to stop `issue #12`, marks its state file stopped, and keeps the worktree. */
  test('It asks the mod to stop the subagent by name and marks it stopped', async () => {
    const checkout = await trainCheckout(repo, []);
    const dir = path.join(checkout.cwd, '.worktrees', 'issue-12');
    git(checkout.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-12');
    const stateFile = path.join(dir, '.state', 'agent', 'agent.json');
    mkdirSync(path.dirname(stateFile), { recursive: true });
    writeFileSync(path.join(dir, '.state', '.gitignore'), '*\n');
    writeFileSync(
      stateFile,
      JSON.stringify({ state: 'working', tries: 1, pid: process.pid }),
    );
    const loop = await startTrain(checkout, {
      ...trainStore(checkout, []),
      'issues/12.json': {
        number: 12,
        title: 'Widget',
        body: '',
        state: 'open',
        labels: ['claim', 'icebox'],
        author: 'thekevinbot',
        url: `https://github.com/${repo}/issues/12`,
        createdAt: '2026-12-14T00:00:00Z',
      },
    });
    const state = () => JSON.parse(readFileSync(stateFile, 'utf8')).state;
    await waitFor(() => state() === 'stopped', 800);
    expect(loop.output().match(/^agent: stop .*\n/gm)).toEqual([
      'agent: stop {"name":"issue #12"}\n',
    ]);
    expect(loop.output()).not.toMatch(/^agent: start /m);
    expect(state()).toBe('stopped');
  });
});
