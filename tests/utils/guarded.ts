import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, vi } from 'vitest';
import { type agentWorld, issue91 } from './agent-world.ts';
import { bootClaude, shown } from './claude-pool.ts';
import { admin } from './github.ts';
import { scriptModel } from './model.ts';

const HOOK_MS = 60_000;
// A refusal by either of tf's guards or by Claude Code itself.
const REFUSAL =
  /\btf(?:-worker)?: |Did you watch it fail|hook error|permission/i;

interface Agent {
  // What only this agent's conversation holds, and what its parents' hold and its own does not.
  has: string;
  without?: string[];
  commands: string[];
  // The Agent call that ends its commands, for one that starts another and waits for it.
  starts?: { description: string; prompt: string; type?: string };
}

interface Script {
  world: () => ReturnType<typeof agentWorld>;
  agents: Agent[];
  // Typed into the main session. Without it, #91 is claimed and tf starts its agent.
  prompt?: string;
  claims?: boolean;
  permissions?: object;
  env?: Record<string, string>;
}

type Claude = Awaited<ReturnType<typeof bootClaude>>;

interface Block {
  type?: string;
  tool_use_id?: string;
  content?: string | { text?: string }[];
}

const idOf = (agent: number, step: number) => `toolu_${agent}_${step}_end`;

const textOf = ({ content = '' }: Block) =>
  typeof content === 'string'
    ? content
    : content.map(({ text = '' }) => text).join('\n');

// The first model call that carries the result of an agent's last command carries those before it too.
const resultsOf = async (
  { github }: Claude,
  agent: number,
  { commands }: Agent,
) => {
  const last = idOf(agent, commands.length);
  const body = await vi.waitFor(
    async () => {
      const { requests } = (await admin('requests/find', {
        method: 'POST',
        body: JSON.stringify({
          method: 'POST',
          urlPathPattern: '/v1/messages',
          headers: { Authorization: { contains: github.token } },
          bodyPatterns: [{ contains: `"tool_use_id":"${last}"` }],
        }),
      })) as { requests: { body: string }[] };
      const [found] = requests;
      if (!found) {
        throw new Error(`agent ${agent} has not run all its commands`);
      }
      return found.body;
    },
    { timeout: HOOK_MS, interval: 50 },
  );
  const { messages } = JSON.parse(body) as {
    messages: { content: string | Block[] }[];
  };
  const results = new Map(
    messages
      .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
      .map(block => [
        block.tool_use_id,
        // Claude Code adds reminders of its own after what the command said.
        textOf(block).split('<system-reminder>')[0] ?? '',
      ]),
  );
  return new Map(
    commands.map((command, i) => [
      command,
      results.get(idOf(agent, i + 1)) ?? 'no answer',
    ]),
  );
};

const callsOf = ({ commands, starts }: Agent, agent: number) => [
  ...commands.map((command, i) => ({
    id: idOf(agent, i + 1),
    tool: 'Bash',
    input: { command, description: 'Run a command' },
  })),
  ...(starts
    ? [
        {
          id: idOf(agent, commands.length + 1),
          tool: 'Agent',
          input: {
            description: starts.description,
            prompt: starts.prompt,
            subagent_type: starts.type ?? 'general-purpose',
            run_in_background: false,
          },
        },
      ]
    : []),
];

// Claude Code with tf's mod, whose agents each run their commands one after the other in a hook, as the model tells them.
// Settings allow Bash and Agent, so only tf's guards can refuse. The tests read what each command got back.
export const guarded = ({
  world,
  agents,
  prompt,
  claims = prompt === undefined,
  permissions = { defaultMode: 'default', allow: ['Agent', 'Bash'] },
  env,
}: Script) => {
  let claude: Claude | undefined;
  let results: Map<string, string>[] = [];
  beforeAll(async () => {
    claude = await bootClaude({
      tests: 1,
      modelDelayMs: 0,
      env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', ...env },
      world: async () => {
        const made = await world();
        mkdirSync(path.join(made.cwd, '.claude'), { recursive: true });
        writeFileSync(
          path.join(made.cwd, '.claude/settings.json'),
          JSON.stringify({ permissions }),
        );
        return made;
      },
    });
    const { github, seed, term } = claude;
    for (const [i, agent] of agents.entries()) {
      await scriptModel(github.token, agent, callsOf(agent, i));
    }
    if (claims) {
      await seed(issue91(['claim']));
    }
    if (prompt !== undefined) {
      term.write(prompt);
      await shown(term.getByText(prompt));
      term.write('\r');
    }
    const session = claude;
    results = await Promise.all(
      agents.map((agent, i) =>
        agent.commands.length > 0 ? resultsOf(session, i, agent) : new Map(),
      ),
    );
  }, HOOK_MS);
  afterAll(() => claude?.purge(), HOOK_MS);
  const got = (command: string, agent: number) =>
    results[agent]?.get(command) ?? 'never run';
  return {
    cwd: () => claude?.cwd ?? '',
    // Those of `commands` refused with `reason` in the answer.
    refused: (commands: string[], reason: string, agent = 0) =>
      commands.filter(command => got(command, agent).includes(reason)),
    // Those of `commands` that were refused for any reason, or never run, with what came back.
    stopped: (commands: string[], agent = 0) =>
      commands
        .map(command => [command, got(command, agent)] as const)
        .filter(([, text]) => text === 'never run' || REFUSAL.test(text)),
  };
};
