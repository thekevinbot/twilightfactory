/**
 * An agent's life past its start: one the session started itself (#1990), one whose transcript goes quiet (#1056,
 * #1060), one that finished (#1276), and one started while the pane's reads hang
 * (#1218). Seen through Claude Code with tf's mod, with the issues in the sync's store (#3396) and a model WireMock
 * answers.
 */
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  agentAnswers,
  agentAtWork,
  agentWorld,
  asked,
  issue91,
  modWithCli,
  stateFileOf,
  worktreeOf,
} from '../../../utils/agent-world.ts';
import {
  claudePerTest,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude.ts';
import { answerModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';
import { timeLeft } from '../../../utils/until.ts';

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

const HOOK_MS = 60_000;

const stateOf = (cwd: string, issue: number) => {
  const file = stateFileOf(cwd, issue);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
};

const until = (
  what: string,
  met: () => boolean | Promise<boolean>,
  timeout = timeLeft(),
) =>
  vi.waitFor(
    async () => {
      if (!(await met())) {
        throw new Error(`not yet: ${what}`);
      }
    },
    { timeout, interval: 10 },
  );

const pulls = async ({ github }: Claude) =>
  (await github.writes()).filter(write => /^POST .*\/pulls$/.test(write));

// For a hook: from an agent's answer, tf's push and its pull request can take a slow runner most of a second.
const opensPull = (claude: Claude) =>
  until(
    'a pull request',
    async () => (await pulls(claude)).length > 0,
    HOOK_MS / 4,
  );

// Types a prompt that has the session start a subagent of its own, named `issue #91`.
const startsOwn = async (claude: Claude, background: boolean) => {
  await answerModel(
    claude.github.token,
    { has: 'please take 91', without: 'tool_use_id' },
    {
      tool: 'Agent',
      input: {
        description: 'issue #91',
        prompt: 'You are the agent for the widget.',
        subagent_type: 'general-purpose',
        run_in_background: background,
      },
    },
  );
  claude.term.write('please take 91');
  await shown(claude.term.getByText('please take 91'), HOOK_MS / 4);
  claude.term.write('\r');
};

/**
 * A subagent the session started itself, then tf took over, still has its issue's commits delivered (#1990). It works
 * in the session's folder, not the issue's worktree, so its answer must still mark that worktree done.
 */
describe('An adopted subagent', () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });

  // The subagent reads a file over and over until the model ends its turn.
  beforeEach(async () => {
    const { cwd, github, seed } = claude();
    writeFileSync(path.join(cwd, 'widget.txt'), 'widget');
    await answerModel(
      github.token,
      { has: 'You are the agent for the widget.', without: 'please take 91' },
      { tool: 'Read', input: { file_path: path.join(cwd, 'widget.txt') } },
    );
    await startsOwn(claude(), true);
    await until(
      'the subagent at work',
      async () =>
        (await asked(claude(), 'You are the agent for the widget.')) > 1,
      HOOK_MS / 4,
    );
    await seed(issue91(['claim']));
    await until(
      'the takeover',
      () => stateOf(cwd, 91).state === 'working',
      HOOK_MS / 4,
    );
    await answerModel(
      github.token,
      { has: 'You are the agent for the widget.', without: 'please take 91' },
      'Done.',
    );
    await opensPull(claude());
  }, HOOK_MS);

  /** The claim has tf take the running `issue #91` subagent over rather than start another, and its answer has tf open the pull request (#1990). */
  test('is taken over by the claim, and its answer has tf open the pull request', {
    tags: ['real'],
  }, async () => {
    expect(await pulls(claude())).toHaveLength(1);
    expect(await asked(claude(), 'Work on issue #91')).toBe(0);
  });
});

/** How tf decides an issue's agent is still alive: by its subagent's transcript, not the session's agent list (#1056, #1060). */
describe("An agent's liveness", () => {
  const issues = (labels: string[]) => ({
    ...openIssue(92, 'Quiet', { labels }),
    ...openIssue(93, 'Fresh', { labels }),
  });
  const claude = claudePerTest({
    modelDelayMs: 60_000,
    world: async () => {
      const made = await agentWorld();
      return { ...made, files: { ...made.files, ...issues([]) } };
    },
  });
  let transcripts = '';

  // #91's agent works in this session, which keeps its subagents' transcripts in one folder.
  beforeEach(async () => {
    const { cwd, seed } = claude();
    await seed(issue91(['claim']));
    const transcript = () =>
      globSync(
        path.join(
          tmpdir(),
          `tf-claude-config-*/projects/*/*/subagents/agent-${stateOf(cwd, 91).agent}.jsonl`,
        ),
      )[0];
    await until(
      "#91's transcript",
      () => transcript() !== undefined,
      HOOK_MS / 4,
    );
    transcripts = path.dirname(transcript() ?? '');
  }, HOOK_MS);

  // An agent of this session that it no longer lists: its state file, and its transcript last written at `at`.
  const unlisted = (issue: number, at: number) => {
    const { cwd } = claude();
    const agent = `a${issue}`;
    const { pid } = stateOf(cwd, 91);
    mkdirSync(path.dirname(stateFileOf(cwd, issue)), { recursive: true });
    writeFileSync(
      stateFileOf(cwd, issue),
      JSON.stringify({ state: 'working', tries: 1, pid, agent }),
    );
    writeFileSync(
      path.join(transcripts, `agent-${agent}.meta.json`),
      JSON.stringify({
        agentType: 'tf-worker',
        cwd: worktreeOf(cwd, issue),
        description: `issue #${issue}`,
      }),
    );
    writeFileSync(
      path.join(transcripts, `agent-${agent}.jsonl`),
      `${JSON.stringify({ type: 'user', agentId: agent, timestamp: new Date(at).toISOString() })}\n`,
    );
  };

  /** #92's transcript is an hour old, so tf counts its agent as gone. #93's was just written, so its agent counts as alive though the session doesn't list it (#1056, #1060). */
  test('ends once its transcript is quiet past the limit, and not while the transcript is fresh, listed or not', async () => {
    const { cwd } = claude();
    const { pid } = stateOf(cwd, 91);
    unlisted(92, Date.now() - 60 * 60_000);
    unlisted(93, Date.now());
    await until("#92's agent gone", () => stateOf(cwd, 92).pid === undefined);
    expect(stateOf(cwd, 92)).toMatchObject({ state: 'working', tries: 1 });
    expect(stateOf(cwd, 93)).toMatchObject({ state: 'working', pid });
    expect(stateOf(cwd, 91)).toMatchObject({ state: 'working', pid });
  });
});

/** The a key treats a finished agent named for an issue as no agent on it (#1276). */
describe('The a key over a finished agent', () => {
  const claude = claudePerTest({
    modelDelayMs: 0,
    world: async () => ({ ...(await checkout(repo)), files: issue91() }),
  });

  // The session's own agent was given other words than tf's task.
  const newAgent = async () => (await asked(claude(), 'Work on issue #91')) > 0;

  // The session's own agent on #91 has finished, and #91 is open in the pane.
  beforeEach(async () => {
    const { term } = claude();
    await startsOwn(claude(), false);
    term.write('\x18');
    term.write('\t');
    await shown(term.getByText('a start an agent'), HOOK_MS / 4);
    term.write('\r');
    await shown(term.getByText('agent · completed'), HOOK_MS / 4);
    await shown(term.getByText('start agent'), HOOK_MS / 4);
  }, HOOK_MS);

  /** For the a key as for the pane. The state file half is in 03-issue/02-agent/key.test.ts. */
  test('a on an issue whose only agent has finished starts a new one', async () => {
    claude().term.write('a');
    await until('the new agent', newAgent);
  });

  /** The key was pressed, and the new agent is at work. */
  describe('Once it started', () => {
    beforeEach(async () => {
      claude().term.write('a');
      await until('the new agent', newAgent, HOOK_MS / 4);
    }, HOOK_MS);

    /** Claude Code slides the message in, so on a slow machine it is whole well after the agent is (#1276). */
    test('a message says which issue it is on', async () => {
      await shown(claude().term.getByText('tf: agent on #91'));
    });
  });
});

/** The mod takes the loop's start requests from its output, so a pane read that never answers (#1209) does not block agent starts (#1218). */
describe('A hung pane read', () => {
  const hung = (cwd: string) => path.join(cwd, '.git/hung');
  const claude = claudePerTest({
    modelDelayMs: 0,
    world: agentWorld,
    plugin: modWithCli(`
      const { Server } = await import('node:http');
      const { existsSync } = await import('node:fs');
      const emit = Server.prototype.emit;
      Server.prototype.emit = function (name, request, ...rest) {
        const hangs = name === 'request' && request.url.startsWith('/pane') && existsSync('.git/hung');
        return hangs || emit.call(this, name, request, ...rest);
      };
    `),
  });

  beforeEach(async () => {
    writeFileSync(hung(claude().cwd), '');
    await agentAtWork(claude());
    await agentAnswers(claude());
    await opensPull(claude());
  }, HOOK_MS);

  /** One stuck read cannot stall every agent: the agent still runs and tf still opens its pull request (#1218). */
  test("does not keep a claimed issue's agent from running to its pull request", async () => {
    expect(await pulls(claude())).toHaveLength(1);
    expect(await asked(claude(), 'Work on issue #91')).toBeGreaterThan(0);
  });
});
