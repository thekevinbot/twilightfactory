/**
 * tf pushes its agents' commits and talks to GitHub for them, so an agent may run neither `gh` nor `git push` (#1131).
 * Its subagents are held to the same, and run no tests, as the box has run out of memory before (#1645). Seen through
 * Claude Code with tf's mod: a model WireMock answers has an agent run each command, and the tests read what came back.
 */
import { describe, expect, test } from 'vitest';
import { agentWorld } from '../../../utils/agent-world.ts';
import { guarded } from '../../../utils/guarded.ts';

// The refusal, which names the file an agent writes instead of commenting on GitHub.
const NO_GH =
  'tf-worker: no gh and no git push. Commit your work; tf pushes it';
const TASK = 'Work on issue #91';

/** Commands that run gh or a push, plainly or inside something else that runs them (#2011, #2070). */
const RUNS = [
  'gh issue view 12',
  'git push origin issue-91',
  'git -C . push',
  'GIT_SSH_COMMAND=x git push',
  'cd . && gh api repos/x/y',
  'false || gh pr list',
  'gh run list | sh',
  'echo 1 | gh issue create -F -',
  'git commit --allow-empty -m "done" && git push origin x',
  // biome-ignore lint/security/noSecrets: a shell command, not a secret.
  "cat > a.txt <<'EOF'\nhello\nEOF\ngit push origin x",
  'echo "$(gh pr view 3)"',
  'echo "`git push origin x`"',
  'cat > a.txt <<EOF\n$(gh pr view 3)\nEOF',
  'bash -c "gh pr list"',
  "sh -c 'git push origin x'",
  'bash -c "bash -c \'gh pr list\'"',
  'eval "gh pr list"',
  "bash <<'EOF'\ngh pr list\nEOF",
  "bash <<< 'git push origin x'",
  'env GH_TOKEN=x gh pr list',
  'command gh pr list',
  'timeout 30 git push origin x',
  'echo 3 | xargs gh pr view',
  '\\gh pr list',
];

/** Commands that only name gh or a push in a file, an edit, a message or a search (#1256, #1522, #1555). */
const NAMES = [
  'echo "tf runs git push for you, not gh" > notes.txt',
  'cat > notes.md <<EOF\nnever \\`git push origin main\\` here\nEOF',
  'cat > run.sh <<\'EOF\'\nbash -c "gh pr list"\nEOF',
  'bash -c "echo \'gh pr list\'"',
  'grep -rn "gh pr" notes.txt || true',
  "sed -i '1a\\\ngh api repos/x/y' notes.txt || true",
  "git commit --allow-empty -m 'Red: `git push origin x` was rejected'",
  'bash -c \'git commit --allow-empty -m "never git push"\'',
  "git commit --allow-empty -F - <<'EOF'\nRed: `git push origin x` was rejected\nEOF",
];

/** The agent tf starts on a claimed issue. */
describe("An issue's agent", () => {
  const agent = guarded({
    world: agentWorld,
    agents: [{ has: TASK, commands: [...RUNS, ...NAMES] }],
  });

  /** A push or a gh call the shell would run is refused wherever it hides, and the refusal says what to do instead. */
  test('may not run gh or git push, plain, chained or inside another shell', () => {
    expect(agent.refused(RUNS, NO_GH)).toEqual(RUNS);
    expect(agent.refused(RUNS, 'comment.md')).toEqual(RUNS);
  });

  /** An agent writes docs, scripts and commit messages about pushes, and those are text. */
  test('may write text that names them', () => {
    expect(agent.stopped(NAMES)).toEqual([]);
  });
});

const GH_AND_PUSH = ['gh pr list', 'git push origin issue-91'];
const TEST_RUNS = [
  'just test',
  'just test -t "It shows help"',
  'pnpm vitest run',
  'SUITE=budget just test',
  'bash -c "just test"',
  "sh -c 'cd . && pnpm vitest run'",
  'eval "just test -t x"',
  "bash <<'EOF'\njust test\nEOF",
  'env CI=1 just test',
];
const TEST_NAMES = [
  'echo "just test"',
  "cat > run.sh <<'EOF'\njust test\nEOF",
  'bash -c "echo \'just test\'"',
];

/**
 * The session starts an agent by hand and names it `issue #91`. It is general-purpose, so only its name says it is tf's
 * (#1131). It starts a helper, and the helper starts another below it.
 */
describe('An agent named for an issue, and those it starts', () => {
  const [ISSUE, HELPER, DEEPER] = [1, 2, 3];
  const chain = guarded({
    world: agentWorld,
    prompt: 'please take 91',
    agents: [
      {
        has: 'please take 91',
        commands: [],
        starts: { description: 'issue #91', prompt: 'You fix the widget.' },
      },
      {
        has: 'You fix the widget.',
        without: ['please take 91'],
        commands: [...GH_AND_PUSH, 'just test -t "It shows help"'],
        starts: { description: 'helper', prompt: 'You help with the fix.' },
      },
      {
        has: 'You help with the fix.',
        without: ['You fix the widget.'],
        commands: [...GH_AND_PUSH, ...TEST_RUNS, ...TEST_NAMES],
        starts: { description: 'look around', prompt: 'You look around.' },
      },
      {
        has: 'You look around.',
        without: ['You help with the fix.'],
        commands: GH_AND_PUSH,
      },
    ],
  });

  /** The guard goes by the name and by who started whom, so no agent under an issue's gets around it (#1645). */
  test('may not run gh or git push at any depth', () => {
    for (const agent of [ISSUE, HELPER, DEEPER]) {
      expect(chain.refused(GH_AND_PUSH, NO_GH, agent)).toEqual(GH_AND_PUSH);
    }
  });

  /** The agent runs its own red spec here; a subagent uses `tf test`, which runs on GitHub Actions (#1645, #2083). */
  test('leave test runs to the agent itself, not its subagents', () => {
    expect(chain.stopped(['just test -t "It shows help"'], ISSUE)).toEqual([]);
    expect(
      chain.refused(TEST_RUNS, 'a subagent runs no tests', HELPER),
    ).toEqual(TEST_RUNS);
    expect(chain.stopped(TEST_NAMES, HELPER)).toEqual([]);
  });
});

/** The session Kevin talks to, and an agent it starts for work of its own. */
describe('The main session', () => {
  const session = guarded({
    world: agentWorld,
    prompt: 'please research this',
    agents: [
      {
        has: 'please research this',
        commands: [...GH_AND_PUSH, 'just test'],
        starts: { description: 'research', prompt: 'You research the repo.' },
      },
      {
        has: 'You research the repo.',
        without: ['please research this'],
        commands: [],
        starts: { description: 'helper', prompt: 'You help the research.' },
      },
      {
        has: 'You help the research.',
        without: ['You research the repo.'],
        commands: [...GH_AND_PUSH, 'just test'],
      },
    ],
  });

  /**
   * It once pushed a conflict's fix while the pull request's own agent worked on it, so it may not push (#2515). It
   * files issues with gh, so it keeps that.
   */
  test('may run gh but not git push', () => {
    const [gh = '', push = ''] = GH_AND_PUSH;
    expect(session.stopped([gh, 'just test'])).toEqual([]);
    expect(
      session.refused([push], 'tf: the main session runs no git push'),
    ).toEqual([push]);
  });

  /** An agent that isn't tf's keeps gh, pushes and tests, and so do those under it (#1645). */
  test("leaves its own agents' subagents free", () => {
    expect(session.stopped([...GH_AND_PUSH, 'just test'], 2)).toEqual([]);
  });
});
