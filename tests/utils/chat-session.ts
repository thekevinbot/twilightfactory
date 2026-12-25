import { spawn } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { whenDone } from './when-done.ts';

type Role = 'user' | 'assistant';

const line = (entry: object) => `${JSON.stringify(entry)}\n`;

// One turn as Claude Code writes it to a session's transcript.
export const chatTurn = (role: Role, text: string) =>
  line(
    role === 'user'
      ? {
          type: 'user',
          origin: { kind: 'human' },
          message: { role, content: text },
        }
      : {
          type: 'assistant',
          message: { role, content: [{ type: 'text', text }] },
        },
  );

// Stands in for the Claude Code session that runs tf's mod (#2172): the spec writes its transcript, which starts as
// `opening`, and runs the mod's relay, `tf session-chat`, beside the loop in `cwd`.
export const chatSession = (
  cwd: string,
  env: Record<string, string>,
  opening = chatTurn('user', 'Watch the trains.'),
) => {
  const transcript = path.join(
    mkdtempSync(path.join(tmpdir(), 'tf-session-')),
    'session.jsonl',
  );
  writeFileSync(transcript, opening);
  // Claude Code keeps long tool output here, so the session's folder is often there before its first subagent.
  const own = transcript.replace(/\.jsonl$/, '');
  mkdirSync(path.join(own, 'tool-results'), { recursive: true });
  const relay = spawn(
    'tf',
    [
      'session-chat',
      '--session',
      String(process.pid),
      '--transcript',
      transcript,
    ],
    {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  let out = '';
  relay.stdout.on('data', chunk => {
    out += String(chunk);
  });
  whenDone(() => {
    relay.kill('SIGKILL');
  });
  // A running subagent beside the transcript, where Claude Code keeps it.
  const subagent = (id: string, description: string, opens: string) => {
    const folder = path.join(own, 'subagents');
    mkdirSync(folder, { recursive: true });
    const meta = (extra: object = {}) =>
      writeFileSync(
        path.join(folder, `agent-${id}.meta.json`),
        JSON.stringify({
          agentType: 'tf:tf-worker',
          cwd,
          description,
          ...extra,
        }),
      );
    const add = (block: object) =>
      appendFileSync(
        path.join(folder, `agent-${id}.jsonl`),
        line({
          isSidechain: true,
          agentId: id,
          timestamp: new Date().toISOString(),
          type: 'assistant',
          message: { role: 'assistant', content: [block] },
        }),
      );
    const says = (text: string) => add({ type: 'text', text });
    meta();
    says(opens);
    return {
      says,
      runs: (what: string) =>
        add({
          type: 'tool_use',
          id: `toolu_${id}`,
          name: 'Bash',
          input: { command: 'ls', description: what },
        }),
      finish: () => meta({ finished: true }),
    };
  };
  return {
    subagent,
    say: (role: Role, text: string) =>
      appendFileSync(transcript, chatTurn(role, text)),
    // Claude Code deletes a session's transcript once it is old.
    forget: () => unlinkSync(transcript),
    // Every message the page sent into the session, in order.
    sent: () =>
      out
        .split('\n')
        .filter(Boolean)
        .map(sent => (JSON.parse(sent) as { text: string }).text),
  };
};
