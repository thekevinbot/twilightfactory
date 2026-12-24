import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// One turn an agent took, spending 1 token in, 10 out, 100 read from the cache and 1000 written to it.
export const turn = (id: string, at: string) => ({
  type: 'assistant',
  timestamp: at,
  message: {
    id,
    role: 'assistant',
    content: [{ type: 'text', text: 'working' }],
    usage: {
      input_tokens: 1,
      output_tokens: 10,
      cache_read_input_tokens: 100,
      cache_creation_input_tokens: 1000,
    },
  },
});

// A subagent's transcript as Claude Code writes it under its config folder: `description` names the agent, and its
// first line is when it started.
export const transcript = (
  config: string,
  cwd: string,
  description: string,
  started: string,
  turns: ReturnType<typeof turn>[] = [],
) => {
  const id = randomUUID();
  const folder = path.join(
    config,
    'projects',
    realpathSync(cwd).replace(/[^a-zA-Z0-9]/g, '-'),
    `session-${id}`,
    'subagents',
  );
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, `agent-${id}.meta.json`),
    JSON.stringify({ agentType: 'tf:tf-worker', cwd, description }),
  );
  const first = {
    type: 'user',
    timestamp: started,
    message: { role: 'user', content: 'Work on it' },
  };
  writeFileSync(
    path.join(folder, `agent-${id}.jsonl`),
    [first, ...turns].map(line => `${JSON.stringify(line)}\n`).join(''),
  );
};
