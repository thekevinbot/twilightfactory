/**
 * What an issue's agent may commit. tf pushes the commits it leaves, so it may not rewrite one already pushed (#1041) or
 * drop one not pushed yet (#1551). It commits a spec only with a `Red:` section (#924), and always through the
 * pre-commit hook (#1833). Seen through Claude Code with tf's mod: a model WireMock answers has the agent tf starts run
 * each command, and the tests read what came back.
 */
import { describe, expect, test } from 'vitest';
import { agentWorld } from '../../../utils/agent-world.ts';
import { commitCases, SPEC } from '../../../utils/commit-cases.ts';
import { guarded } from '../../../utils/guarded.ts';

const TASK = 'Work on issue #91';

/** Commands that move the branch, each on a copy of a repository of its own. */
describe('Rewriting the branch', () => {
  const { on, make } = commitCases();
  const overPushed = on('pushed', [
    'git reset HEAD~1',
    'git reset --soft HEAD~1',
    'git reset --hard HEAD^',
    'git reset --mixed origin/main',
    'git commit --amend --no-edit',
    'git add -A && git commit --amend -m "Keep a tab picked"',
    'git rebase origin/main',
    'git rebase -i HEAD~1',
  ]);
  const overUnpushed = on('unpushed', [
    'git reset --hard origin/main',
    'git reset --hard HEAD~1',
    'git reset HEAD~1',
    'git reset --soft HEAD^',
    'git fetch -q origin && git reset --hard origin/main',
    "bash -c 'git reset --hard HEAD~1'",
    'sh -c "git reset --soft HEAD^"',
  ]);
  const harmless = [
    ...on('pushed', [
      'git reset',
      'git reset HEAD pushed.ts',
      'git reset -- pushed.ts',
      'git reset --hard',
      'git reset --hard origin/issue-12',
      'git rebase --abort',
      'git commit --allow-empty -m "Fix bar"',
    ]),
    ...on('ahead', [
      'git commit --amend --no-edit',
      'git rebase origin/issue-12',
    ]),
    ...on('unpushed', [
      'git reset --hard',
      'git reset HEAD local.ts',
      'git reset -- local.ts',
      'git commit --amend --no-edit',
      'git rebase origin/main',
      "cat > undo.sh <<'EOF'\ngit reset --hard HEAD~1\nEOF",
    ]),
    ...on('neverPushed', ['git reset HEAD~1']),
  ];
  const agent = guarded({
    world: () => {
      make();
      return agentWorld();
    },
    agents: [
      { has: TASK, commands: [...overPushed, ...overUnpushed, ...harmless] },
    ],
  });

  /** An agent reset a commit tf had pushed and made it again, so tf's next push failed (#1041). */
  test('is refused over a commit already on origin', () => {
    expect(
      agent.refused(overPushed, 'already pushed to origin/issue-12'),
    ).toEqual(overPushed);
  });

  /** An agent started again after a crash reset away the commit its dead run had left for it (#1551). */
  test('is refused when it drops a commit not on origin yet', () => {
    expect(agent.refused(overUnpushed, 'not pushed yet')).toEqual(overUnpushed);
  });

  /** Unstaging, amending or rebasing a commit only this branch has, and a reset only written to a file, lose nothing. */
  test('is let through when every commit is kept', () => {
    expect(agent.stopped(harmless)).toEqual([]);
  });
});

/** Commits of a spec, whose message must quote how the spec failed. */
describe('Committing a spec', () => {
  const { on, make } = commitCases();
  const unseen = [
    ...on('specStaged', [
      'git commit -m "Add the spec"',
      'git commit -m "Add the spec" -m "It checks bar."',
      "git commit -F - <<'EOF'\nAdd the spec\n\nIt checks bar.\nEOF",
      // biome-ignore lint/security/noSecrets: a shell command, not a secret.
      'git commit -m "$(cat <<\'EOF\'\nAdd the spec\n\nIt checks bar.\nEOF\n)"',
      'git commit -F plain.txt',
      `bash -c 'git commit -m "Add the spec"'`,
      `eval 'git commit -m "Add the spec"'`,
    ]),
    ...on('specNew', [
      `git add ${SPEC} && git commit -m "Add the spec"`,
      'git add -A && git commit -m "Add the spec"',
    ]),
    ...on('specChanged', [
      `git add ${SPEC} && git commit -m "Change the spec"`,
      'git add -A && git commit -m "Change the spec"',
    ]),
  ];
  const fine = [
    ...on('specStaged', [
      'git commit -m "Add the spec" -m "Red: bar.test.ts: expected 1 to be 2"',
      "git commit -F - <<'EOF'\nAdd the spec\n\nRed: bar.test.ts\n  expected 1 to be 2\nEOF",
      // biome-ignore lint/security/noSecrets: a shell command, not a secret.
      'git commit -m "$(cat <<\'EOF\'\nAdd the spec\n\nRed: docs only, no behaviour to test.\nEOF\n)"',
      'git commit -F red.txt',
      `bash -c 'git commit -m "Add the spec" -m "Red: it failed"'`,
      'git commit',
      'git commit --amend --no-edit',
    ]),
    ...on('specNew', [
      'git add -A && git commit -m "Add the spec" -m "Red: expected 1 to be 2"',
    ]),
    ...on('specChanged', [
      `git add ${SPEC} && git commit -m "Change it" -m "Red: expected 1 to be 2"`,
    ]),
    ...on('sourceStaged', ['git commit -m "Fix bar"']),
    ...on('merging', ['git commit -m "Merge main into issue-12"']),
  ];
  const agent = guarded({
    world: () => {
      make();
      return agentWorld();
    },
    agents: [{ has: TASK, commands: [...unseen, ...fine] }],
  });

  /** Wherever the message comes from, and whether the spec was staged before or by the same command (#924). */
  test('without a Red: section is asked whether it was seen to fail', () => {
    expect(
      agent.refused(unseen, 'Did you watch it fail on its assertion?'),
    ).toEqual(unseen);
    expect(agent.refused(unseen, '`Red:`')).toEqual(unseen);
  });

  /**
   * The answer under `Red:` is trusted. A commit with no message on its line, one with no spec, and a merge that brings
   * in main's specs, which the agent never wrote (#2929), are not asked.
   */
  test('with one goes through, as does a commit with no spec of its own', () => {
    expect(agent.stopped(fine)).toEqual([]);
  });
});

const SKIPS = [
  'git commit --no-verify -m "done"',
  'git commit -m "done" --no-verify',
  'git commit -n -m "done"',
  'git commit -anm "done"',
  'git -C sub commit -n -m "done"',
  'git add . && git commit --no-verify -m "done"',
  'LEFTHOOK=0 git commit -m "done"',
  'LEFTHOOK=false git commit -m "done"',
  'LEFTHOOK="0" git commit -m "done"',
  'export LEFTHOOK=0; git commit -m "done"',
  'env LEFTHOOK=false git commit -m "done"',
  "bash -c 'git commit --no-verify -m done'",
  'sh -c "git commit -n -m done"',
  'eval "git commit --no-verify -m done"',
  'bash -c "LEFTHOOK=0 git commit -m done"',
  // biome-ignore lint/security/noSecrets: a shell command, not a secret.
  "bash <<'EOF'\nexport LEFTHOOK=false\ngit commit -m done\nEOF",
];
const SKIP_NAMES = [
  'git commit --allow-empty -m "Deny git commit --no-verify and -n"',
  // biome-ignore lint/security/noSecrets: a shell command, not a secret.
  "git commit --allow-empty -m 'Deny LEFTHOOK=0 and LEFTHOOK=false'",
  'git commit --allow-empty -F - <<EOF\nDeny --no-verify and LEFTHOOK=0\nEOF',
  'echo "LEFTHOOK=0 skips the hook" > notes.txt',
  'grep -rn -- "--no-verify" notes.txt',
  'git log -n 3',
  'git commit --allow-empty -m "done"',
  `bash -c 'git commit --allow-empty -m "Deny --no-verify"'`,
  "cat > notes.md <<'EOF'\ngit commit --no-verify\nEOF",
];

/** The pre-commit hook is the only lint check, as CI runs none (#1833). */
describe('Skipping the pre-commit hook', () => {
  const agent = guarded({
    world: agentWorld,
    agents: [{ has: TASK, commands: [...SKIPS, ...SKIP_NAMES] }],
  });

  /** By flag or by lefthook's own switch, plainly or inside another shell (#2083). */
  test('is refused', () => {
    expect(agent.refused(SKIPS, 'commit through the pre-commit hook')).toEqual(
      SKIPS,
    );
  });

  /** A message, a file or a search that names the flags skips nothing (#1256). */
  test('may be named in text', () => {
    expect(agent.stopped(SKIP_NAMES)).toEqual([]);
  });
});
