import { randomBytes, randomUUID } from 'node:crypto';
import { agentsFrom, drawAgentRows } from './agent-rows.ts';
import { type Conversation, MODEL, type Reason, callsIn, converse, tell, textIn } from './conversation.ts';
import { raise, raiseByMod } from './hooks.ts';
import { type HookGroup, refusal } from './permissions.ts';
import { repaint } from './repaint.ts';
import { session } from './session.ts';
import { type Tool, toolsWith } from './tools.ts';
import { agentTranscript } from './transcript.ts';

interface Registered {
  name: string;
  prompt: string;
  tools: string[];
  hooks?: { PreToolUse?: HookGroup[] };
}

type Status = 'running' | 'completed' | 'failed' | 'killed';

interface Agent {
  id: string;
  description: string;
  type: string;
  startTime: number;
  parentId: string | undefined;
  spawnedBy: string | undefined;
  status: Status;
  conversation: Conversation;
}

interface Ask {
  prompt: string;
  description: string;
  subagentType: string;
  cwd?: string;
  model?: string;
}

// Who asked: the mod, or an agent or session that called the Agent tool.
interface From {
  toolUseId: string;
  parentId?: string;
  spawnedBy?: string;
  background: boolean;
  // What the agent said in the end.
  report: (text: string) => void;
}

const GENERAL = 'general-purpose';

const types = new Map<string, Registered | undefined>([[GENERAL, undefined]]);
const agents = new Map<string, Agent>();
let viewedId: string | undefined;

const infoOf = ({ conversation: { cwd, heardAt, tokens }, description, status, ...about }: Agent) => ({
  ...about,
  kind: 'local_agent',
  description,
  label: description,
  status,
  taskStatus: status,
  cwd,
  model: MODEL,
  tokenCount: tokens,
  tokenSamples: [],
  hasRow: status === 'running',
  ...(heardAt === undefined ? {} : { lastRequest: { at: heardAt, model: MODEL } }),
});

export const listAgents = () => [...agents.values()].map(infoOf);

agentsFrom(() => listAgents().filter(({ hasRow }) => hasRow));

// The agent whose chat is on the screen in place of the session's.
export const viewed = () => agents.get(viewedId ?? '');

export const viewAgent = (id: string) => {
  if (!agents.has(id)) {
    return { deny: `no agent ${id}` };
  }
  viewedId = id;
  repaint();
  return {};
};

export const registerAgent = async (type: Registered) => {
  const agent = `tf:${type.name}`;
  types.set(agent, type);
  return { agent };
};

const STATUS: Record<Reason, Status> = { answer: 'completed', aborted: 'killed', error: 'failed' };
const REPORTED: Record<Reason, string> = { answer: 'completed', aborted: 'stopped', error: 'failed' };

// The agent's one turn, and what the mod makes of its end.
const work = async (agent: Agent, finish: () => void, background: boolean) => {
  const { id: agentId, parentId: parentAgentId, type: subagentType, conversation, startTime } = agent;
  const { text, reason } = await converse(conversation);
  agent.status = STATUS[reason];
  finish();
  await drawAgentRows();
  const turn = { answer: text, durationMs: Date.now() - startTime, isAborted: reason === 'aborted', turnId: randomUUID(), agentId, reason };
  await raise('turn.complete', turn, e => ({ text: e.answer }));
  const report = { agentId, parentAgentId, subagentType, provider: 'agent', background, status: REPORTED[reason], text };
  const { text: reported = '' } = await raise<{ text?: string }>('agent.report', report, e => ({ text: String(e.text) }));
  return reported;
};

const begin = ({ prompt, description, subagentType, cwd = session().cwd }: Ask, { parentId, spawnedBy, background, report }: From) => {
  const id = `a${randomBytes(8).toString('hex')}`;
  const type = types.get(subagentType);
  const { record, finish } = agentTranscript({ id, agentType: subagentType, description, cwd });
  const conversation: Conversation = {
    agentId: id,
    cwd,
    messages: [],
    entries: [{ mark: '  ', text: prompt }],
    inbox: [],
    tools: toolsWith(agentTool({ parentId: id, cwd, told: text => void conversation.inbox.push(text) }), type?.tools),
    hooks: type?.hooks?.PreToolUse ?? [],
    system: async () => type?.prompt ?? 'You are an agent of the Claude Code mock.',
    record,
    stopping: new AbortController(),
    tokens: 0,
  };
  const agent: Agent = { id, description, type: subagentType, startTime: Date.now(), parentId, spawnedBy, status: 'running', conversation };
  agents.set(id, agent);
  tell(conversation, prompt);
  void drawAgentRows();
  void work(agent, finish, background).then(report);
  return { model: MODEL, agentId: id };
};

// Starts an agent unless its type is unknown, or a hook or rule refuses it.
const start = async (ask: Ask, from: From, raised = raise): Promise<{ model?: string; agentId?: string; deny?: string }> => {
  const { prompt, description, subagentType, cwd } = ask;
  if (!types.has(subagentType)) {
    return { deny: `Agent type '${subagentType}' not found. Available agents: ${[...types.keys()].join(', ')}` };
  }
  const e = {
    tool_use_id: from.toolUseId,
    prompt,
    description,
    subagentType,
    provider: 'agent',
    parentModel: MODEL,
    parentAgentId: from.parentId,
    background: from.background,
    fork: false,
    cwd,
  };
  return raised('agent.spawn', e, () => begin(ask, from));
};

// $.agent.spawn, which the same hooks and rules can refuse as the Agent tool.
export const spawnAgent = async (ask: Ask) => {
  const id = `toolu_${randomUUID()}`;
  const { prompt, description, subagentType } = ask;
  const call = { type: 'tool_use' as const, id, name: 'Agent', input: { prompt, description, subagent_type: subagentType } };
  const refused = await refusal(call, { cwd: session().cwd, hooks: [] });
  return refused === undefined ? start(ask, { toolUseId: id, spawnedBy: 'tf', background: true, report: () => undefined }, raiseByMod) : { deny: refused };
};

interface Parent {
  parentId?: string;
  cwd: string;
  // Takes the report of an agent it did not wait for.
  told: (text: string) => void;
}

const notice = (text: string) => `<task-notification>\n${text}\n</task-notification>`;

// The Agent tool. One not run in the background is waited for, and its report is the tool's result.
export const agentTool =
  ({ parentId, cwd, told }: Parent): Tool =>
  async ({ prompt, description, subagent_type: type = GENERAL, run_in_background: background = true }, { id }) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const ask = { prompt: String(prompt), description: String(description), subagentType: String(type), cwd };
    const { deny, agentId } = await start(ask, { toolUseId: id, parentId, background: Boolean(background), report: resolve });
    if (deny !== undefined) {
      return { text: deny, isError: true };
    }
    if (!background) {
      return { text: await promise };
    }
    void promise.then(text => told(notice(text)));
    return { text: `Async agent launched successfully.\nagentId: ${agentId}` };
  };

export const stopAgent = (id: string) => {
  const agent = agents.get(id);
  if (agent?.status !== 'running') {
    return { deny: `No running task found with ID: ${id}` };
  }
  agent.conversation.stopping.abort();
  return { message: `Successfully stopped task: ${id}` };
};

// $.session.send: an agent at work reads it with its next request.
export const sendTo = async ({ to: { agentId }, text }: { to: { agentId: string }; text: string }) => {
  const agent = agents.get(agentId);
  if (agent?.status !== 'running') {
    return { isDelivered: false, reason: `No agent ${agentId} is running` };
  }
  agent.conversation.inbox.push(text);
  return { isDelivered: true };
};

// $.session.messages of an agent: the newest `last`.
export const messagesOf = async ({ agentId, last }: { agentId: string; last: number }) => {
  const agent = agents.get(agentId);
  return agent
    ? agent.conversation.messages.slice(-last).map(({ role, content }) => ({
        role,
        text: textIn(content),
        toolUses: callsIn(content).map(({ name: tool, input }) => ({ tool, input })),
      }))
    : { deny: `no agent ${agentId}` };
};
