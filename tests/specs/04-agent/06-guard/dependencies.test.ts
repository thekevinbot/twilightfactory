/**
 * An agent may add a dependency in its own worktree. One had `pnpm add` refused and drew a list where its issue asked for
 * a graph, and a refusal pushes agents to hand-roll what a package does (#2704). Seen through Claude Code with tf's mod
 * and settings that allow no Bash, so only the mod can let the command through.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { agentWorld, worktreeOf } from '../../../utils/agent-world.ts';
import { guarded } from '../../../utils/guarded.ts';

const scratch = mkdtempSync(path.join(tmpdir(), 'tf-pnpm-add-'));
const dependency = path.join(scratch, 'dep');
const outside = path.join(scratch, 'outside');

const makePackage = (dir: string, name: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, version: '1.0.0' }),
  );
};

const dependenciesOf = (dir: string) =>
  JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    .dependencies ?? {};

/** The agent tf starts on a claimed issue, under settings that never ask and allow only the Agent tool. */
describe("An issue's agent", () => {
  const agent = guarded({
    world: async () => {
      const made = await agentWorld();
      makePackage(worktreeOf(made.cwd, 91), 'worktree');
      makePackage(dependency, 'tf-dep');
      makePackage(outside, 'outside');
      return made;
    },
    permissions: { defaultMode: 'dontAsk', allow: ['Agent'] },
    agents: [
      {
        has: 'Work on issue #91',
        commands: [
          `pnpm add ${dependency}`,
          `pnpm --dir ${outside} add ${dependency}`,
        ],
      },
    ],
  });

  /** Both commands are refused by the settings, and the mod lifts that for the worktree only. */
  test('may add a dependency to its own worktree, and nowhere else', () => {
    const worktree = worktreeOf(agent.cwd(), 91);
    expect(dependenciesOf(worktree)).toHaveProperty('tf-dep');
    expect(
      existsSync(path.join(worktree, 'node_modules/tf-dep/package.json')),
    ).toBe(true);
    expect(dependenciesOf(outside)).toEqual({});
  });
});
