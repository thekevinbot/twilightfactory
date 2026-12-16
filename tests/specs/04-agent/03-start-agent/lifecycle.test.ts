/**
 * Agent lifecycle cases that need a fake model answering Claude Code's subagents, or the loop's systemd journal. Both
 * lived in the WireMock harness being cut (#3396), and the seeded-store harness has neither yet, so each test throws
 * until it does rather than being dropped.
 */
import { describe, test } from 'vitest';

const NO_HARNESS =
  'No seeded-store harness yet for a fake model answering subagents or for the loop journal (#3396)';

/**
 * A subagent the session started itself, then tf took over, still marks its issue's worktree done (#1990). It works in
 * the session's folder, not the issue's worktree, so the worktree's state file must say complete when it answers, or
 * tf never delivers its commits.
 */
describe('An adopted subagent', () => {
  /** Takes over a running `issue #91` subagent with a start request, then checks the worktree's state file once it answers (#1990). */
  test("A start request that takes over a running subagent marks the worktree's state file complete when it answers", () => {
    throw new Error(NO_HARNESS);
  });
});

/** How tf decides an issue's agent is still alive: by its subagent's transcript, not the session's agent list (#1056, #1060). */
describe("An agent's liveness", () => {
  /**
   * "Agent process alive?" follows the subagent's own transcript. A quiet transcript drops the pid so tf restarts the
   * agent; a fresh one keeps it, whether or not the session lists the subagent (#1056, #1060).
   */
  test("A working state file loses its pid once its subagent's transcript is quiet past TF_HUNG_MS, and keeps it while the transcript is fresh, listed or not", () => {
    throw new Error(NO_HARNESS);
  });
});

/** The a key treats a finished agent named for an issue as no agent on it (#1276). */
describe('The a key over a finished agent', () => {
  /**
   * A finished agent named for the issue is no agent on it, for the a key as for the pane. The fake model starts an
   * agent described as `issue #91`, and every later request ends its turn, so that agent finishes (#1276). The state
   * file half is in 03-issue/02-agent/key.test.ts.
   */
  test('a on an issue whose only agent has finished starts a new one', () => {
    throw new Error(NO_HARNESS);
  });
});

/** Repeated start requests for one issue start only one subagent (#1854). */
describe('Repeated start requests', () => {
  /**
   * While a start is slow, the loop's wait for the state file to say working runs out, and each next tick asks for the
   * issue's agent again. The later asks must not start a second agent (#1854).
   */
  test('Several ticks asking for an issue agent that is starting or working start only one subagent', () => {
    throw new Error(NO_HARNESS);
  });
});

/**
 * The mod follows the loop's journal from the repository it already knows, so a `tf state` that never answers (#1209)
 * does not block agent starts (#1218).
 */
describe('A hung tf state', () => {
  /** With `tf state` hung, the mod still reads the journal and runs the agent to complete, so one stuck command cannot stall every agent (#1218). */
  test("A start request in the loop's journal runs its agent while tf state never answers", () => {
    throw new Error(NO_HARNESS);
  });
});
