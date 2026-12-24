import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from './child.ts';
import { raise } from './hooks.ts';
import type { ToolUse } from './model-call.ts';
import { session } from './session.ts';

// A settings hook on a tool call, as .claude/settings.json and a registered agent give it.
export interface HookGroup {
  matcher?: string;
  hooks: { command: string }[];
}

interface Settings {
  permissions?: { defaultMode?: string; allow?: string[]; deny?: string[] };
  hooks?: { PreToolUse?: HookGroup[] };
}

export interface Caller {
  agentId?: string;
  cwd: string;
  // The caller's own hooks, beside the settings'.
  hooks: HookGroup[];
}

interface Ruling {
  decision: 'allow' | 'ask' | 'deny';
  reason?: string;
  rule?: string;
}

const settings = async (): Promise<Settings> => {
  const file = path.join(session().cwd, '.claude/settings.json');
  return JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
};

const decisionIn = (stdout: string) => {
  try {
    return JSON.parse(stdout).hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined;
  } catch {
    // A hook may print anything; only JSON decides.
  }
};

// Why the hook refuses the call: by exit code 2, or by the JSON it prints.
const refusedByHook = async (command: string, { name, input, id }: ToolUse, { cwd }: Caller) => {
  const { id: sessionId, transcriptPath, cwd: project } = session();
  const given = {
    session_id: sessionId,
    transcript_path: transcriptPath,
    cwd,
    hook_event_name: 'PreToolUse',
    tool_name: name,
    tool_input: input,
    tool_use_id: id,
  };
  const ran = await runProcess(['sh', '-c', command], { cwd, env: { CLAUDE_PROJECT_DIR: project }, input: JSON.stringify(given) });
  if (ran.exitCode === 2) {
    return `PreToolUse:${name} hook error: [${command}]: ${ran.stderr}`;
  }
  const said = decisionIn(ran.stdout);
  return said?.permissionDecision === 'deny' ? (said.permissionDecisionReason ?? 'refused by a hook') : undefined;
};

// The tools Claude Code runs without asking.
const FREE = ['Read', 'Glob', 'Grep', 'Agent'];

// What the rules say of the tool. The mock knows only rules that name a whole tool.
const ruling = (tool: string, { defaultMode = 'default', allow = [], deny = [] }: NonNullable<Settings['permissions']>): Ruling => {
  const narrow = [...allow, ...deny].find(rule => rule.includes('('));
  if (narrow) {
    throw new Error(`the mock reads no rule like ${narrow}`);
  }
  if (deny.includes(tool)) {
    return { decision: 'deny', reason: `Permission to use ${tool} has been denied.`, rule: tool };
  }
  if (allow.includes(tool) || FREE.includes(tool)) {
    return { decision: 'allow' };
  }
  return defaultMode === 'dontAsk'
    ? { decision: 'deny', reason: `Permission to use ${tool} has been denied because Claude Code is running in don't ask mode.` }
    : { decision: 'ask', reason: `Permission to use ${tool} needs an answer, and the mock asks nobody.` };
};

// Why the call may not run, or undefined when it may: the hooks first, then the rules, which the mod's tool.check can
// overrule.
export const refusal = async (call: ToolUse, caller: Caller) => {
  const { permissions = {}, hooks } = await settings();
  const matching = [...(hooks?.PreToolUse ?? []), ...caller.hooks].filter(({ matcher = '.*' }) => new RegExp(`^(?:${matcher})$`).test(call.name));
  const commands = matching.flatMap(group => group.hooks);
  for (const { command } of commands) {
    const refused = await refusedByHook(command, call, caller);
    if (refused !== undefined) {
      return refused;
    }
  }
  const e = { tool: call.name, input: call.input, tool_use_id: call.id, agentId: caller.agentId };
  const { decision, reason } = await raise<Ruling>('tool.check', e, () => ruling(call.name, permissions));
  return decision === 'allow' ? undefined : (reason ?? `Permission to use ${call.name} has been denied.`);
};
