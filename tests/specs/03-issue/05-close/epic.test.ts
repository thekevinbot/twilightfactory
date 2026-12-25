/**
 * An epic closes once every sub-issue has closed (#1130): the issue machine closes it as completed. An epic with an open
 * sub-issue, and a plain issue with none, stay open. The issues come from the sync's store (#3396, #3399).
 */
import { expect, test } from 'vitest';
import { mainRun } from '../../../utils/store.ts';
import { startTrain, warmTrain } from '../../../utils/train.ts';
import { trainCheckout } from '../../../utils/train-git.ts';
import { settledAfter, until } from '../../../utils/until.ts';

const repo = 'acme/widgets';
warmTrain(repo, { merge: 'main' });

const issue = (
  number: number,
  state: string,
  fields: Record<string, unknown> = {},
) => ({
  [`issues/${number}.json`]: {
    number,
    title: `Issue ${number}`,
    body: '',
    state,
    labels: [],
    author: 'thekevinbot',
    url: `https://github.com/${repo}/issues/${number}`,
    createdAt: '2026-12-14T00:00:00Z',
    ...fields,
  },
});

/**
 * Epic #130's sub-issues are all closed (#131 completed, #132 not planned). Epic #140 still has #141 open, and #90 has
 * no sub-issues.
 */
test('It closes an open epic once every sub-issue is closed, and leaves the others open', async () => {
  const checkout = await trainCheckout(repo, []);
  const sha = checkout.main;
  const { github, output } = await startTrain(checkout, {
    'main.json': { branch: 'main', sha },
    'runs/1.json': mainRun(1, sha),
    ...issue(130, 'open'),
    ...issue(131, 'closed', { parent: 130, stateReason: 'completed' }),
    ...issue(132, 'closed', { parent: 130, stateReason: 'not_planned' }),
    ...issue(140, 'open'),
    ...issue(141, 'open', { parent: 140 }),
    ...issue(90, 'open'),
  });
  const closes = async () =>
    (await github.requests())
      .filter(
        ({ method, absoluteUrl }) =>
          method === 'PATCH' && /\/issues\/\d+$/.test(absoluteUrl),
      )
      .map(({ absoluteUrl, body }) => ({
        issue: absoluteUrl.replace(/.*\/issues\//, '#'),
        body: JSON.parse(String(body)),
      }));
  let before = 0;
  await until(async () => {
    const at = output().length;
    if ((await closes()).length > 0) {
      return true;
    }
    before = at;
    return false;
  });
  // Then until the loop has gone quiet, for a wrong close to show.
  await settledAfter(output, before);
  const sent = await closes();
  expect(sent[0]).toEqual({
    issue: '#130',
    body: { state: 'closed', state_reason: 'completed' },
  });
  expect([...new Set(sent.map(close => close.issue))]).toEqual(['#130']);
});
