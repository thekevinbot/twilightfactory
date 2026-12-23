/**
 * One Claude Code session per repository writes (#623): the first, whose loop answers. A later one says so on its pane
 * and starts no agent, or one issue would get two (#625). A loop started first in the same checkout stands in for the
 * older session.
 */
import { describe, expect, test } from 'vitest';
import {
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { admin } from '../../../utils/github.ts';
import { checkout } from '../../../utils/repo.ts';

type Claude = ReturnType<ReturnType<typeof claudePool>>;

// How many model calls carry the prompt of an agent on issue #91.
const prompts = async ({ github }: Claude) => {
  const { count } = await admin('requests/count', {
    method: 'POST',
    body: JSON.stringify({
      method: 'POST',
      urlPath: '/v1/messages',
      headers: { Authorization: { contains: github.token } },
      bodyPatterns: [{ contains: 'Work on issue #91' }],
    }),
  });
  return count as number;
};

const pressA = ({ term }: Claude) => {
  term.write('\x18');
  term.write('\t');
  return shown(term.getByText('a start an agent')).then(() => term.write('a'));
};

/** A session opened while an older one of the repository runs. */
describe('A session that is not the active one', () => {
  const claude = claudePool({
    tests: 1,
    modelDelayMs: 0,
    behindOlder: true,
    // On the board from the start: with no loop of its own, this session hears of no change.
    world: async () => ({
      ...(await checkout(repo)),
      files: openIssue(91, 'Open and in review'),
    }),
    // The row cuts the rest off.
    started: term => shown(term.getByText('⚠ read-only: another'), 30_000),
  });

  /** The a key names the reason and leaves the issue to the active session (#625). */
  test('starts no agent on the a key', async () => {
    const { github, term } = claude();
    await pressA(claude());
    await shown(term.getByText(/tf: no agent on #91: read-only/));
    expect(await prompts(claude())).toBe(0);
    expect(await github.writes()).toEqual([]);
  });
});
