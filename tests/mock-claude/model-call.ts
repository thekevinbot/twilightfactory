import { setTimeout as sleep } from 'node:timers/promises';

export interface ToolUse {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export type Block = { type: 'text'; text: string } | ToolUse | { type: 'tool_result'; tool_use_id: string; content: string; is_error: boolean };

export interface Message {
  role: 'user' | 'assistant';
  content: Block[];
}

interface Ask {
  model: string;
  system: string;
  messages: Message[];
  tools: string[];
  signal: AbortSignal;
  // Called once the API begins to answer.
  heard: () => void;
}

interface Streamed {
  type: string;
  index?: number;
  content_block?: Block;
  delta?: { text?: string; partial_json?: string };
  usage?: { output_tokens: number };
}

const TRIES = 10;
const FIRST_WAIT_MS = 500;
const LONGEST_WAIT_MS = 32_000;

const events = (body: string): Streamed[] =>
  body
    .split('\n')
    .filter(line => line.startsWith('data: '))
    .map(line => JSON.parse(line.slice('data: '.length)));

// The message a stream of server-sent events spells out.
const readAnswer = (body: string) => {
  const content: Block[] = [];
  const inputs: string[] = [];
  let tokens = 0;
  for (const { index = 0, content_block: started, delta, usage } of events(body)) {
    if (started) {
      content[index] = { ...started };
    }
    const block = content[index];
    if (delta?.text !== undefined && block?.type === 'text') {
      block.text += delta.text;
    }
    if (delta?.partial_json !== undefined) {
      inputs[index] = (inputs[index] ?? '') + delta.partial_json;
    }
    tokens += usage?.output_tokens ?? 0;
  }
  for (const [index, input] of inputs.entries()) {
    const block = content[index];
    if (input && block?.type === 'tool_use') {
      block.input = JSON.parse(input);
    }
  }
  return { content, tokens };
};

const askOnce = async ({ model, system, messages, tools, signal, heard }: Ask) => {
  const response = await globalThis.fetch(`${process.env.ANTHROPIC_BASE_URL}/v1/messages`, {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      authorization: `Bearer ${process.env.ANTHROPIC_AUTH_TOKEN}`,
    },
    body: JSON.stringify({
      model,
      max_tokens: 32_000,
      stream: true,
      system: [{ type: 'text', text: system }],
      messages,
      tools: tools.map(name => ({ name, description: name, input_schema: { type: 'object' } })),
    }),
  });
  if (!response.ok) {
    throw new Error(`API Error: ${response.status}`);
  }
  heard();
  return readAnswer(await response.text());
};

// One request to the model, tried again for a while when it fails, as Claude Code does.
export const callModel = async (ask: Ask) => {
  for (let tried = 1; ; tried += 1) {
    try {
      return await askOnce(ask);
    } catch (error) {
      if (ask.signal.aborted || tried === TRIES) {
        throw error;
      }
    }
    await sleep(Math.min(FIRST_WAIT_MS * 2 ** (tried - 1), LONGEST_WAIT_MS), undefined, { signal: ask.signal });
  }
};
