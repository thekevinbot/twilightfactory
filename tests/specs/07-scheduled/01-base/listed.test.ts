/**
 * `tf agents` lists the scheduled agents tf's loop runs, for the pane's robot list and the review site (#1258, #2370). The
 * loop reads `agents/<name>/agent.json` itself, so the list and what runs agree.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';
import { warmLoop } from '../../../utils/warm-loop.ts';

// Fourteen hours ahead of UTC, so a cron read in local time would show another hour.
const tf = warmLoop('acme/widgets', { env: { TZ: 'Pacific/Kiritimati' } });

const run = async (...args: string[]) => {
  const { cwd, env } = tf();
  const { stdout } = await promisify(execFile)('tf', args, {
    cwd,
    env: { ...process.env, ...env },
  });
  return stdout;
};

const agent = (name: string, config: object) => {
  const dir = path.join(tf().cwd, 'agents', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'agent.json'),
    JSON.stringify({ name, label: name, cron: '0 3 * * *', ...config }),
  );
  writeFileSync(path.join(dir, 'system.md'), 'Check the pane.\n');
};

/** The scheduled agents, as `tf agents` and `tf prompt agent` show them. */
describe('The scheduled agents', () => {
  /**
   * An inactive agent is listed as such, so Kevin sees what he can turn on (#2347). A disabled one never runs, so it is
   * left out and can't be run. `0 3 * * *` fires at 03:00 UTC whatever the machine's time zone (#2378), and so does the
   * last fire, which the countdown's clock runs from (#2952).
   */
  test('tf agents lists each with its fires in UTC and whether it is active, and leaves out a disabled one', async () => {
    agent('bare', {});
    agent('off', { active: false });
    agent('gone', { disabled: true });
    const fires = {
      cron: '0 3 * * *',
      next: expect.stringMatching(/T03:00:00\.000Z$/),
      last: expect.stringMatching(/T03:00:00\.000Z$/),
    };
    expect(JSON.parse(await run('agents', '--json'))).toEqual([
      { name: 'bare', ...fires, active: true },
      { name: 'off', ...fires, active: false },
    ]);
    expect(JSON.parse(await run('run-agent', 'gone', '--json'))).toEqual({
      queued: false,
      message: 'gone is not a scheduled agent',
    });
  });

  /** A typo in one agent's cron leaves it listed with no fires, and the others' as they are, so Kevin sees which to mend. */
  test('An agent whose cron makes no sense is listed without fires', async () => {
    agent('good', {});
    agent('typo', { cron: 'every morning' });
    expect(JSON.parse(await run('agents', '--json'))).toEqual([
      expect.objectContaining({ name: 'good', next: expect.any(String) }),
      { name: 'typo', cron: 'every morning', active: true },
    ]);
  });

  /** Notes are the agent's memory between runs. The task names their folder and says they are committed, as an offer: Kevin wanted them optional (#1360). */
  test('An agent is offered a committed notes folder of its own', async () => {
    agent('qa', {});
    const line = (await run('prompt', 'agent', 'qa'))
      .split('\n')
      .find(row => row.includes('`agents/qa/notes/`'));
    expect(line).toMatch(/committed/);
    expect(line).toMatch(/if you want/);
    expect(line).not.toMatch(/\bmust\b|\balways\b/i);
  });
});
