import fs from 'node:fs/promises';
import path from 'node:path';
import { listAgents, messagesOf, registerAgent, sendTo, spawnAgent, stopAgent, viewAgent } from './agents.ts';
import { logLine } from './chat-log.ts';
import { endSpawned, runProcess, spawnProcess } from './child.ts';
import { httpFetch } from './http-fetch.ts';
import { focusByMod, invalidate, openPane, panes } from './pane.ts';
import { byTimer, isPerson } from './person.ts';
import { ask } from './question.ts';
import { session } from './session.ts';
import { toast } from './toast.ts';
import { submitByMod } from './turn.ts';
import { readValue, writeValue } from './values.ts';

const ELEMENTS = { Box: 'Box', Text: 'Text', Button: 'Button', Input: 'Input', Markdown: 'Markdown' };

const present = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  );

const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

const sleep = (ms: number) =>
  new Promise<void>(resolve => {
    setTimeout(resolve, ms);
  });

const timers = new Set<NodeJS.Timeout>();

const cancelled = (timer: NodeJS.Timeout) => {
  clearTimeout(timer);
  timers.delete(timer);
};

const cancelling = (timer: NodeJS.Timeout) => {
  timers.add(timer);
  return { cancel: () => cancelled(timer) };
};

const after = (ms: number, act: () => unknown) => cancelling(setTimeout(() => byTimer(act), ms));

const every = (ms: number, act: () => unknown) => cancelling(setInterval(() => byTimer(act), ms));

const callTool = async ({ tool, task_id: task }: { tool: string; task_id: string }) => {
  if (tool !== 'TaskStop') {
    throw new Error(`the mock calls no ${tool}`);
  }
  return stopAgent(task);
};

interface Opening {
  id: string;
  title: string;
  rows?: number;
  focus?: boolean;
}

const open = ({ id, title, rows, focus = false }: Opening) => openPane({ id, title, rows }, { person: isPerson(), focus });

// `$`: the part of Claude Code's engine that tf's mod uses, each call with the shape Claude Code gives it.
export const engineFor = (root: string) => ({
  plugin: { name: 'tf', root },
  state: { read: readValue, write: writeValue },
  ui: {
    resolve: () => ELEMENTS,
    invalidate,
    open,
    panes: async () => panes(),
    focus: ({ key }: { key: string }) => focusByMod(key),
    toast,
    log: (text: string, { to }: { to?: string } = {}) => {
      if (to !== 'debug') {
        logLine(text);
      }
    },
    ask,
    view: async ({ agentId }: { agentId: string }) => viewAgent(agentId),
    copy: async () => ({ isCopied: true }),
  },
  clock: { now: async () => Date.now(), sleep, after, every },
  env: { get: async (name: string) => process.env[name] },
  fs: { exists: present, read: (file: string) => fs.readFile(file, 'utf8'), write, rename: fs.rename },
  process: { run: runProcess, spawn: spawnProcess },
  http: { fetch: httpFetch },
  command: { register: async () => ({}) },
  agent: { list: async () => listAgents(), register: registerAgent, spawn: spawnAgent },
  session: { info: async () => session(), messages: messagesOf, send: sendTo },
  prompt: { submit: submitByMod },
  tool: { call: callTool },
});

const unanswered = () => Promise.withResolvers().promise;

// Ends what a mod still had going when it was reloaded: its timers, its processes, and every call it makes from here on.
export const cutOff = ($: ReturnType<typeof engineFor>) => {
  timers.forEach(cancelled);
  endSpawned();
  for (const noun of Object.values<Record<string, unknown>>($)) {
    for (const [name, call] of Object.entries(noun)) {
      noun[name] = typeof call === 'function' ? unanswered : call;
    }
  }
};
