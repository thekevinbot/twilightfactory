/**
 * `tf issue` is how agents and Kevin read issues (#2662). The loop answers from the sync's copy of GitHub, so reading
 * them spends none of the GitHub calls every agent shares (#3273).
 */
import { describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { storedIssue } from '../../utils/store.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

const command = (...args: string[]) => runTf(tf().cwd, tf().env, ...args);

const numbers = ({ stdout }: { stdout: string }) =>
  JSON.parse(stdout).map(({ number }: { number: number }) => number);

/** Open #90 and #91 and closed #89, which GitHub's own list holds none of. */
describe('tf issue list', () => {
  const seed = () =>
    tf().seed({
      'issues/89.json': storedIssue(repo, 89, {
        state: 'closed',
        body: 'The Widget is gone.',
      }),
      'issues/90.json': storedIssue(repo, 90, { labels: ['bug'] }),
      'issues/91.json': storedIssue(repo, 91, { title: 'Paint the widget' }),
    });

  /** Its fields name nothing of GitHub's, so another tracker could answer the same command (#2662). */
  test('lists the open issues, newest first, and reads nothing from GitHub', async () => {
    await seed();
    const listed = await command('issue', 'list', '--json');
    expect(numbers(listed)).toEqual([91, 90]);
    expect(JSON.parse(listed.stdout)[1]).toEqual({
      number: 90,
      title: 'Issue 90',
      state: 'open',
      author: 'octocat',
      labels: ['bug'],
      url: `https://github.com/${repo}/issues/90`,
    });
    expect(
      (await tf().github.requests()).filter(({ method }) => method === 'GET'),
    ).toEqual([]);
  });

  /** `--state` picks the closed ones, and `--search` finds text in a title or a body, whatever its case. */
  test('lists closed issues, and searches titles and bodies', async () => {
    await seed();
    const [closed, found] = await Promise.all([
      command('issue', 'list', '--state', 'closed', '--json'),
      command(
        'issue',
        'list',
        '--state',
        'all',
        '--search',
        'WIDGET',
        '--json',
      ),
    ]);
    expect(numbers(closed)).toEqual([89]);
    expect(numbers(found)).toEqual([91, 89]);
  });
});

/** These once printed a stack trace that blamed the loop for not reading GitHub (#2241). */
describe('A target that does not exist', () => {
  /** An issue nobody filed, a number that isn't one, and a scheduled agent with no folder: one line each, naming it. */
  test('is named in one line, and the command fails', async () => {
    await tf().seed();
    const answers = await Promise.all([
      command('issue', '999999', '--json'),
      command('issue', 'abc', '--json'),
      command('prompt', 'agent', 'nope'),
    ]);
    expect(answers.map(({ code }) => code)).toEqual([1, 1, 1]);
    const [missing, notNumber, agent] = answers.map(({ stderr }) => stderr);
    expect(missing).toBe('tf: no issue #999999\n');
    expect(notNumber).toBe('tf: no issue abc\n');
    expect(agent).toMatch(/^tf: .*nope.*\n$/);
  });
});
