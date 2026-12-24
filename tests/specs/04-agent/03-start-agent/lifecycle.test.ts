/**
 * An agent's life past its start: one the session started itself (#1990), one whose transcript goes quiet (#1056,
 * #1060), one that finished (#1276), one asked for several times (#1854), and one started while the pane's reads hang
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
  claudePool,
  openIssue,
  repo,
  shown,
} from '../../../utils/claude-pool.ts';
import { answerModel } from '../../../utils/model.ts';
import { checkout } from '../../../utils/repo.ts';

type Claude = ReturnType<ReturnType<typeof claudePool>>;

const HOOK_MS = 60_000;

const stateOf = (cwd: string, issue: number) => {
  const file = stateFileOf(cwd, issue);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
};

const until = (
  what: string,
  met: () => boolean | Promise<boolean>,
  timeout: number,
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
  const claude = claudePool({ tests: 1, modelDelayMs: 0, world: agentWorld });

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
  test('is taken over by the claim, and its answer has tf open the pull request', async () => {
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
  const claude = claudePool({
    tests: 1,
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
    await until(
      "#92's agent gone",
      () => stateOf(cwd, 92).pid === undefined,
      900,
    );
    expect(stateOf(cwd, 92)).toMatchObject({ state: 'working', tries: 1 });
    expect(stateOf(cwd, 93)).toMatchObject({ state: 'working', pid });
    expect(stateOf(cwd, 91)).toMatchObject({ state: 'working', pid });
  });
});

/** The a key treats a finished agent named for an issue as no agent on it (#1276). */
describe('The a key over a finished agent', () => {
  const claude = claudePool({
    tests: 1,
    modelDelayMs: 0,
    world: async () => ({ ...(await checkout(repo)), files: issue91() }),
  });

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
    const { term } = claude();
    term.write('a');
    await shown(term.getByText('tf: agent on #91'));
  });
});

/** Repeated start requests for one issue start only one subagent (#1854). */
describe('Repeated start requests', () => {
  const witness = (labels: string[] = []) =>
    openIssue(92, 'Fix another thing', { labels });
  // The loop asks again while the task's read is slow, and once more after the start.
  const claude = claudePool({
    tests: 1,
    modelDelayMs: 60_000,
    world: async () => {
      const made = await agentWorld();
      return { ...made, files: { ...made.files, ...witness() } };
    },
    plugin: modWithCli(`
      const { writeFileSync } = await import('node:fs');
      const { Server } = await import('node:http');
      const emit = Server.prototype.emit;
      Server.prototype.emit = function (name, request, ...rest) {
        if (name === 'request' && request.url.startsWith('/prompt')) {
          setTimeout(() => emit.call(this, name, request, ...rest), 100);
          return true;
        }
        return emit.call(this, name, request, ...rest);
      };
      const write = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk, ...rest) => {
        if (/^agent: start /.test(chunk)) {
          for (const ms of [20, 50]) {
            setTimeout(() => write(chunk), ms);
          }
          setTimeout(() => {
            write(chunk);
            writeFileSync('.git/repeated', '');
          }, 400);
        }
        return write(chunk, ...rest);
      };
    `),
  });

  beforeEach(async () => {
    const { cwd, seed } = claude();
    await seed(issue91(['claim']));
    await until(
      'the last repeat',
      () => existsSync(path.join(cwd, '.git/repeated')),
      HOOK_MS / 4,
    );
    // The mod takes requests in turn, so with #92's agent started it has taken every repeat for #91.
    await seed(witness(['claim']));
    await until(
      'the agent on #92',
      async () => (await asked(claude(), 'Work on issue #92')) > 0,
      HOOK_MS / 4,
    );
  }, HOOK_MS);

  /** While a start is slow, the loop's wait for it runs out and it asks for the issue's agent again. The later asks must not start a second agent (#1854). */
  test('start only one subagent while it is starting or working', async () => {
    expect(await asked(claude(), 'Work on issue #91')).toBe(1);
  });
});

/** The mod takes the loop's start requests from its output, so a pane read that never answers (#1209) does not block agent starts (#1218). */
describe('A hung pane read', () => {
  const hung = (cwd: string) => path.join(cwd, '.git/hung');
  const claude = claudePool({
    tests: 1,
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
