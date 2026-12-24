import { type Entry, addTo } from './chat-log.ts';
import { type Block, type Message, type ToolUse, callModel } from './model-call.ts';
import { type Caller, refusal } from './permissions.ts';
import type { Tool } from './tools.ts';
import type { Origin, Recorder } from './transcript.ts';

// What a session or an agent has said and been told, and what it may do.
export interface Conversation extends Caller {
  messages: Message[];
  // The same as the chat shows it.
  entries: Entry[];
  // What it is told while it works, which its next request carries.
  inbox: string[];
  tools: Map<string, Tool>;
  system: () => Promise<string>;
  record: Recorder;
  stopping: AbortController;
  // When the model last began to answer, and how much it has said.
  heardAt?: number;
  tokens: number;
}

export type Reason = 'answer' | 'aborted' | 'error';

export const MODEL = process.env.ANTHROPIC_MODEL ?? '';

const put = (to: Conversation, message: Message, origin?: Origin) => {
  to.messages.push(message);
  to.record(message, origin);
};

export const tell = (to: Conversation, text: string, origin?: Origin) => put(to, { role: 'user', content: [{ type: 'text', text }] }, origin);

export const textIn = (content: Block[]) => content.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('\n');

export const callsIn = (content: Block[]) => content.filter((block): block is ToolUse => block.type === 'tool_use');

const show = ({ entries }: Conversation, content: Block[]) => {
  for (const block of content) {
    if (block.type === 'text') {
      addTo(entries, { mark: '● ', text: block.text });
    } else if (block.type === 'tool_use') {
      addTo(entries, { mark: '● ', text: `${block.name}(${Object.values(block.input).join(', ')})` });
    }
  }
};

const runCall = async (by: Conversation, call: ToolUse): Promise<Block> => {
  const refused = await refusal(call, by);
  const run = by.tools.get(call.name);
  const { text, isError = false } =
    refused === undefined && run
      ? await run(call.input, { cwd: by.cwd, signal: by.stopping.signal, id: call.id })
      : { text: refused ?? `No such tool available: ${call.name}`, isError: true };
  return { type: 'tool_result', tool_use_id: call.id, content: text, is_error: isError };
};

const request = async (by: Conversation) => {
  const { content, tokens } = await callModel({
    model: MODEL,
    system: await by.system(),
    messages: by.messages,
    tools: [...by.tools.keys()],
    signal: by.stopping.signal,
    heard: () => {
      by.heardAt = Date.now();
    },
  });
  by.tokens += tokens;
  put(by, { role: 'assistant', content });
  show(by, content);
  return content;
};

// Asks the model and runs the tools it calls, until it answers with none.
const untilAnswered = async (by: Conversation): Promise<string> => {
  const content = await request(by);
  const next: Block[] = [];
  for (const call of callsIn(content)) {
    next.push(await runCall(by, call));
  }
  next.push(...by.inbox.splice(0).map((text): Block => ({ type: 'text', text })));
  if (next.length === 0) {
    return textIn(content);
  }
  put(by, { role: 'user', content: next });
  return untilAnswered(by);
};

// One turn, which ends with an answer, by a stop, or with an error the model's API gave to the last.
export const converse = async (by: Conversation): Promise<{ text: string; reason: Reason }> => {
  try {
    return { text: await untilAnswered(by), reason: 'answer' };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    addTo(by.entries, { mark: '● ', text });
    return { text, reason: by.stopping.signal.aborted ? 'aborted' : 'error' };
  }
};
