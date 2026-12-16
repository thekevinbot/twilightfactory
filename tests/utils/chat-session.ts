import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

// Stands in for the Claude Code session that runs tf's mod (#2172): the spec writes its transcript and runs the mod's
// relay, `tf session-chat`, beside the loop in `cwd`.
export const chatSession = (cwd: string, env: Record<string, string>) => {
  const transcript = path.join(
    mkdtempSync(path.join(tmpdir(), 'tf-session-')),
    'session.jsonl',
  );
  writeFileSync(
    transcript,
    `${JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Watch the trains.' } })}\n`,
  );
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
      stdio: 'ignore',
    },
  );
  onTestFinished(() => {
    relay.kill('SIGKILL');
  });
  // A running subagent beside the transcript, where Claude Code keeps it.
  const subagent = (id: string, description: string, says: string) => {
    const folder = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, `agent-${id}.meta.json`),
      JSON.stringify({ agentType: 'tf:tf-worker', cwd, description }),
    );
    appendFileSync(
      path.join(folder, `agent-${id}.jsonl`),
      `${JSON.stringify({ isSidechain: true, agentId: id, timestamp: new Date().toISOString(), type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: says }] } })}\n`,
    );
  };
  return { subagent };
};
