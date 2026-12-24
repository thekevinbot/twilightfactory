import { agentTool } from './agents.ts';
import { add, chatEntries, clearLog } from './chat-log.ts';
import { type Conversation, MODEL, converse, tell } from './conversation.ts';
import { raise } from './hooks.ts';
import { invalidate } from './pane.ts';
import { newSession, session } from './session.ts';
import { toolsWith } from './tools.ts';
import { type Origin, sessionTranscript } from './transcript.ts';
import { dropValues } from './values.ts';

interface Section {
  id: string;
  text: string;
  scope: 'shared' | 'session';
}

const OWN: Section = { id: 'mock', text: 'You are the Claude Code mock.', scope: 'shared' };

const compose = async (tools: string[]) => {
  const e = { model: MODEL, promptModel: MODEL, surfaces: ['terminal'], tools, outputStyle: null, traits: [] };
  const { sections } = await raise<{ sections: Section[] }>('prompt.compose', e, () => ({ sections: [OWN] }));
  return sections.map(({ text }) => text).join('\n\n');
};

const begin = (): Conversation => {
  const { cwd } = session();
  const tools = toolsWith(agentTool({ cwd, told: text => take(text, { kind: 'task-notification' }) }));
  return {
    cwd,
    messages: [],
    entries: chatEntries,
    inbox: [],
    tools,
    hooks: [],
    system: () => compose([...tools.keys()]),
    record: sessionTranscript(),
    stopping: new AbortController(),
    tokens: 0,
  };
};

// The conversation since the session began, from its first message on.
let conversation: Conversation | undefined;

const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

const turn = async (text: string, origin: Origin) => {
  conversation ??= begin();
  if (origin.kind !== 'task-notification') {
    add({ mark: '❯ ', text });
  }
  tell(conversation, text, origin);
  const from = Date.now();
  const { text: answer, reason } = await converse(conversation);
  const durationMs = Date.now() - from;
  await raise('turn.complete', { answer, durationMs, isAborted: false, turnId: crypto.randomUUID(), reason }, e => ({ text: e.answer }));
  add({ mark: '✻ ', text: `Brewed for ${Math.round(durationMs / 1000)}s · done ${clock.format(new Date())}` });
};

// Turns go one at a time, and what is sent during one waits for its end.
let last = Promise.resolve();

const queue = (act: () => Promise<void>) => {
  last = last.then(act);
  return last;
};

const take = (text: string, origin: Origin) => {
  void queue(() => turn(text, origin));
};

export const submitByPerson = (text: string) => take(text, { kind: 'human' });

// $.prompt.submit, which resolves once the prompt is in, not once it is answered.
export const submitByMod = async ({ text, asUser = false }: { text: string; asUser?: boolean }) => {
  take(text, asUser ? { kind: 'human' } : { kind: 'plugin', name: 'tf' });
  return { text };
};

// /clear: a new session in the same process, with none of the mod's values.
export const clear = () =>
  queue(async () => {
    await raise('session.load', {}, () => {
      const id = newSession();
      conversation = undefined;
      clearLog();
      add({ mark: '❯ ', text: '/clear' });
      dropValues();
      invalidate();
      return { id };
    });
  });
