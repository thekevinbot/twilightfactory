/**
 * Commands tf can't carry out. Each says why in one line and fails, so an agent that ran one knows it changed nothing
 * (#2241).
 */
import { describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { storedIssue } from '../../utils/store.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);
const command = (...args: string[]) => runTf(tf().cwd, tf().env, ...args);

/** Open issue #91, and no open pull request. */
describe('A command tf refuses', () => {
  /** GitHub refuses the label, so no agent starts and the issue stays as it was. */
  test('tf claim says what GitHub answered', async () => {
    const { github, seed } = tf();
    await seed({ 'issues/91.json': storedIssue(repo, 91) });
    await github.refuseLabels(91);
    const { code, stderr } = await command('claim', '91');
    expect(stderr).toMatch(/^tf: couldn't claim #91: .*No labels today.*\n$/);
    expect(code).toBe(1);
  });

  /** Only an open pull request can leave the train for one of its own (#2447). */
  test('tf fork says when there is no such open pull request', async () => {
    await tf().seed();
    const { code, stderr } = await command('fork', '15');
    expect(stderr).toBe(
      "tf: couldn't fork #15: #15 is not an open pull request into main\n",
    );
    expect(code).toBe(1);
  });

  /** JSON is all it prints so far, and asking for it by name leaves room for a screen for people (#2662). */
  test('tf issue asks for --json', async () => {
    const { code, stdout, stderr } = await command('issue', '91');
    expect({ code, stdout, stderr }).toEqual({
      code: 1,
      stdout: '',
      stderr: "error: required option '--json' not specified\n",
    });
  });
});
