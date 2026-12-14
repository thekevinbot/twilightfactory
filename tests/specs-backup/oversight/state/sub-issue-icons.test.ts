/** Sub-issue rows in `tf state` (#1145). */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test, vi } from 'vitest';
import { wiremockEnv } from '../../../utils/wiremock.ts';
import { gitRepo } from '../../../utils/repos.ts';
import { cli, startLoop } from '../../../utils/tf.ts';

interface Row {
  number: number;
  icon: string;
  status: string;
  subIssues?: Row[];
}

// The loop fills its local copy of the issues once it starts, so a read waits, up to 30s, for `done` (#3399). Past
// that, the last read goes to the assertions.
const settled = <T>(load: () => Promise<T>, done: (value: T) => boolean): Promise<T> =>
  vi
    .waitFor(
      async () => {
        const value = await load();
        if (!done(value)) {
          throw new Error('the loop has not filled its copy yet');
        }
        return value;
      },
      { timeout: 30_000, interval: 500 },
    )
    .catch(load);

/**
 * Epic #120 has sub-issues #121 and #122 open and #123 closed. Each gets the icon and status a top-level row would, so an
 * epic reads like the rest of the pane. Its sub-issues come from tf's local copy of the issues, which the loop fills once
 * it starts, so the read waits for all three (#3399).
 */
test('It gives sub-issue rows the same icon and status as top-level rows', async () => {
  const cwd = await gitRepo();
  const env = startLoop(cwd, { ...process.env, ...wiremockEnv('pr-pane/epics', undefined, 'gho_epics') });
  const subIssues = async () => {
    const { stdout } = await promisify(execFile)(cli[0], [...cli.slice(1), 'state', '--json'], { cwd, env, encoding: 'utf8' });
    return (JSON.parse(stdout).issues as Row[]).find(({ number }) => number === 120)?.subIssues ?? [];
  };
  const subs = await settled(subIssues, list => list.length === 3);
  const rows = Object.fromEntries(subs.map(({ number: n, icon, status }) => [n, { icon, status }]));
  expect(rows).toMatchObject({
    121: { icon: '● ', status: 'UNCLAIMED' },
    122: { icon: '● ', status: 'UNCLAIMED' },
    123: { icon: '✅', status: 'MERGED' },
  });
}, 60_000);
