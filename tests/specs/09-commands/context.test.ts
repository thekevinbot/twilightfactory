/**
 * `tf context` prints how tf works and the rules its agents follow, for harnesses that don't expand the `@` import in
 * AGENTS.md (#145).
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';

/**
 * It needs no repository and no running loop. The text points at each state machine's README as the source of truth, and
 * says how an agent flags a decision for Kevin: where the file goes and the four parts of its comment (#1945).
 */
test('tf context prints how tf works, where its machines are described and how to flag a decision', async () => {
  const { code, stdout } = await runTf(
    await mkdtemp(path.join(tmpdir(), 'tf-context-')),
    {},
    'context',
  );
  expect(code).toBe(0);
  expect(stdout).toMatch(/^# Twilight Factory$/m);
  for (const machine of ['system', 'issue', 'pull-request', 'train', 'agent']) {
    expect(stdout).toContain(`state-machines/${machine}/README.md`);
  }
  expect(stdout).toContain('.tf/review/{hash}/comment.toml');
  for (const part of ['Changed:', 'Why:', 'Risk:', 'Check:']) {
    expect(stdout).toContain(`\`${part}\``);
  }
});
