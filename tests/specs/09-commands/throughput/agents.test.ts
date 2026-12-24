/**
 * `tf throughput` counts what tf's agents cost: how often each was started and the tokens it spent. An agent that keeps
 * restarting, stuck or confused, stands out (#3219, #3213). It reads the transcripts Claude Code already keeps of each
 * `issue #N` and `pr #N` subagent, so tf stores nothing of its own.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';
import { runTf } from '../../../utils/command.ts';
import { checkout } from '../../../utils/repo.ts';
import { transcript, turn } from '../../../utils/transcripts.ts';

let cwd: string;
let config: string;
beforeEach(async () => {
  ({ cwd } = await checkout('acme/widgets'));
  config = await mkdtemp(path.join(tmpdir(), 'tf-claude-'));
}, 60_000);

const throughput = async (...args: string[]) =>
  (
    await runTf(
      cwd,
      { TZ: 'UTC', CLAUDE_CONFIG_DIR: config },
      'throughput',
      '--since',
      '2026-12-07',
      ...args,
    )
  ).stdout;

/** Issue #5's agent started three times, once before the first day, pull request #7's once, and one is no agent of tf's. */
describe('Agent starts', () => {
  beforeEach(() => {
    transcript(config, cwd, 'issue #5', '2026-12-06T09:00:00Z');
    transcript(config, cwd, 'issue #5', '2026-12-07T10:00:00Z');
    transcript(config, cwd, 'issue #5', '2026-12-08T11:00:00Z');
    transcript(config, cwd, 'pr #7', '2026-12-07T12:00:00Z');
    transcript(config, cwd, 'Explore the code', '2026-12-07T13:00:00Z');
  });

  /** A restart is any start but the target's first, so #5's two starts in the window are both restarts (#3219). */
  test('count per issue and pull request, with how many were restarts', async () => {
    expect(JSON.parse(await throughput('--json')).agents).toEqual([
      {
        target: 'issue #5',
        starts: 2,
        restarts: 2,
        at: ['2026-12-07T10:00:00.000Z', '2026-12-08T11:00:00.000Z'],
      },
      {
        target: 'pr #7',
        starts: 1,
        restarts: 0,
        at: ['2026-12-07T12:00:00.000Z'],
      },
    ]);
  });

  /** The table a person reads names each target with both counts. */
  test('print as a row per issue and pull request', async () => {
    expect(await throughput()).toMatch(/^issue #5\s+2\s+2$/m);
  });
});

/** Three turns of tf's agents since the first day, one of them written twice, one turn before it, and one of another agent. */
describe('Tokens', () => {
  beforeEach(() => {
    const start = '2026-12-07T09:59:00Z';
    transcript(config, cwd, 'issue #5', start, [
      turn('m1', '2026-12-07T10:00:00Z'),
      turn('m1', '2026-12-07T10:00:01Z'),
      turn('m2', '2026-12-08T10:00:00Z'),
    ]);
    const later = '2026-12-08T11:00:00Z';
    transcript(config, cwd, 'pr #9', later, [turn('m3', later)]);
    transcript(config, cwd, 'Explore the code', later, [turn('m4', later)]);
    const before = '2026-12-06T11:00:00Z';
    transcript(config, cwd, 'issue #6', before, [turn('m5', before)]);
  });

  /** Claude Code writes a turn's usage once per block of its text, so a turn seen twice counts once (#3213). */
  test('add up per day and per issue or pull request', async () => {
    const one = { input: 1, output: 10, cacheRead: 100, cacheWrite: 1000 };
    const two = { input: 2, output: 20, cacheRead: 200, cacheWrite: 2000 };
    expect(JSON.parse(await throughput('--json')).tokens).toEqual({
      days: [
        { day: '2026-12-07', ...one },
        { day: '2026-12-08', ...two },
      ],
      agents: [
        { agent: 'issue #5', ...two },
        { agent: 'pr #9', ...one },
      ],
    });
  });
});
