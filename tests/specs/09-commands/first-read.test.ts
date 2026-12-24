/**
 * In a new checkout tf's copy of GitHub is empty until its first read of GitHub ends. A command that asks for issues in
 * that time waits for it, rather than say there are none (#1667, #3396).
 */
import { expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { storedIssue } from '../../utils/store.ts';
import { until } from '../../utils/until.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const tf = warmLoop(repo);

// The command starts first. The read that brings issue #91 ends once tf has had time to answer without it.
const askedEarly = async (...args: string[]) => {
  const asked = runTf(tf().cwd, tf().env, ...args);
  let answered = false;
  void asked.then(() => {
    answered = true;
  });
  await until(() => answered, 150);
  await tf().seed({ 'issues/91.json': storedIssue(repo, 91) });
  return asked;
};

/** It said `no issue #91`, which reads as if nobody had filed it. */
test('tf issue finds an issue the first read brings', async () => {
  const { code, stdout, stderr } = await askedEarly('issue', '91', '--json');
  expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
  expect(JSON.parse(stdout)).toMatchObject({ number: 91, title: 'Issue 91' });
});

/** It listed nothing, as in a repository with no issues. */
test('tf issue list holds an issue the first read brings', async () => {
  const { stdout } = await askedEarly('issue', 'list', '--json');
  expect(JSON.parse(stdout)).toMatchObject([{ number: 91 }]);
});

/** Agents and Kevin read it to see what is open. */
test('tf status holds an issue the first read brings', async () => {
  const { stdout } = await askedEarly('status');
  expect(stdout).toContain('#91 "Issue 91"');
});
