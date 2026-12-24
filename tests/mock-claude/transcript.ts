import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Message } from './model-call.ts';
import { session } from './session.ts';

export type Origin = { kind: 'human' } | { kind: 'plugin'; name: string } | { kind: 'task-notification' };

export type Recorder = (message: Message, origin?: Origin) => void;

// Appends each message to `file`, one JSON line each, in the shape of Claude Code's own.
const writer = (file: string, cwd: string, of: { isSidechain: boolean; agentId?: string }): Recorder => {
  mkdirSync(path.dirname(file), { recursive: true });
  const { id: sessionId } = session();
  let parentUuid: string | null = null;
  return (message, origin) => {
    const uuid = randomUUID();
    const line = { parentUuid, ...of, type: message.role, message, origin, uuid, timestamp: new Date().toISOString(), cwd, sessionId };
    appendFileSync(file, `${JSON.stringify(line)}\n`);
    parentUuid = uuid;
  };
};

export const sessionTranscript = () => {
  const { transcriptPath, cwd } = session();
  return writer(transcriptPath, cwd, { isSidechain: false });
};

interface About {
  id: string;
  agentType: string;
  description: string;
  cwd: string;
}

// A subagent's transcript, beside its session's, and the file about the agent that goes with it.
export const agentTranscript = ({ id: agentId, ...about }: About) => {
  const file = path.join(session().transcriptPath.replace(/\.jsonl$/, ''), 'subagents', `agent-${agentId}`);
  const record = writer(`${file}.jsonl`, about.cwd, { isSidechain: true, agentId });
  const writeAbout = (more: object) => writeFileSync(`${file}.meta.json`, JSON.stringify({ ...about, ...more }));
  writeAbout({});
  return { record, finish: () => writeAbout({ finished: true }) };
};
