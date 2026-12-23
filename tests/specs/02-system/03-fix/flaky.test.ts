/**
 * A train retries a failed spec up to three times (#3532), so a flaky test can pass a train without anyone seeing it
 * fail. tf files a bug for each test that failed and then passed, one open bug per test (#3541). The run and its flaky
 * tests sit in a seeded store, as the sync writes them (#3396), and the specs read what tf sends GitHub.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { trainRun } from '../../../utils/train.ts';
import { mainRun } from '../../../utils/store.ts';
import { warmLoop } from '../../../utils/warm-loop.ts';

const repo = 'acme/widgets';
const TEST = 'tests/specs/pane.test.ts > The pane > shows the train';
const MESSAGE = 'AssertionError: expected "idle" to be "testing"';
const RUN = `https://github.com/${repo}/actions/runs/51`;
const JOB = `${RUN}/job/511`;
const tf = warmLoop(repo);

// What tf posted to `route` once its store holds main's passing run, a train that just passed on a retry and `files`.
const posted = async (route: string, files: Record<string, unknown> = {}) => {
  const { sha, github, seed } = tf();
  await seed({
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'runs/51.json': trainRun(repo, 51, 'train', 'b'.repeat(40), {
      updatedAt: new Date().toISOString(),
      jobs: [
        {
          id: 511,
          name: 'Train tests',
          status: 'completed',
          conclusion: 'success',
          flaky: [{ test: TEST, message: MESSAGE }],
        },
      ],
    }),
    ...files,
  });
  const to = async (end: string) =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'POST' && absoluteUrl.endsWith(`/repos/${repo}${end}`),
      )
      .map(({ body }) => JSON.parse(body) as { title?: string; body: string });
  const deadline = Date.now() + 800;
  while ((await to(route)).length === 0 && Date.now() < deadline) {
    await sleep(25);
  }
  return { sent: await to(route), to };
};

/** tf files a bug for each test a train passed only on a retry, and keeps one open bug per test (#3541). */
describe('Flaky tests become bugs', () => {
  /** The bug names the spec, quotes the failure and links the run and the job, so whoever fixes it can find the log (#3541). */
  test('A test that failed and then passed on a retry in a train gets a bug with its name, message and links', async () => {
    const { sent } = await posted('/issues');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.title).toBe(`Flaky test: ${TEST}`);
    expect(sent[0]?.body).toContain(MESSAGE);
    expect(sent[0]?.body).toContain(`Run: ${RUN}\n`);
    expect(sent[0]?.body).toContain(`Job: ${JOB}\n`);
  });

  /** A test with an open bug gets the new run added to that bug, not a second bug (#3541). */
  test('A later flake of a test with an open bug adds to that bug instead of filing another', async () => {
    const { sent, to } = await posted('/issues/90/comments', {
      'issues/90.json': {
        number: 90,
        title: `Flaky test: ${TEST}`,
        body: 'Failed in an earlier train.',
        state: 'open',
        labels: ['icebox'],
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toContain(MESSAGE);
    expect(sent[0]?.body).toContain(JOB);
    expect(await to('/issues')).toEqual([]);
  });
});
