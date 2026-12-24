import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from './child.ts';

interface Result {
  text: string;
  isError?: boolean;
}

export type Tool = (input: Record<string, unknown>, at: { cwd: string; signal: AbortSignal; id: string }) => Promise<Result>;

const read: Tool = async ({ file_path: file }, { cwd }) => {
  try {
    const text = await readFile(path.resolve(cwd, String(file)), 'utf8');
    return {
      text: text
        .split('\n')
        .map((line, i) => `${i + 1}\t${line}`)
        .join('\n'),
    };
  } catch {
    return { text: 'File does not exist.', isError: true };
  }
};

const bash: Tool = async ({ command }, { cwd, signal }) => {
  const { exitCode, stdout, stderr } = await runProcess(['bash', '-c', String(command)], { cwd, signal, env: { CLAUDECODE: '1' } });
  const said = [stdout, stderr]
    .map(text => text.trimEnd())
    .filter(Boolean)
    .join('\n');
  return exitCode === 0 ? { text: said || '(Bash completed with no output)' } : { text: `Exit code ${exitCode}\n${said}`, isError: true };
};

const missing =
  (name: string): Tool =>
  async () => {
    throw new Error(`the mock runs no ${name}`);
  };

const TOOLS: Record<string, Tool> = {
  Read: read,
  Bash: bash,
  ...Object.fromEntries(['Edit', 'Write', 'Glob', 'Grep'].map(name => [name, missing(name)])),
};

// The tools a session or an agent has, by name, with its own way to start agents.
export const toolsWith = (agent: Tool, names = [...Object.keys(TOOLS), 'Agent']) =>
  new Map(names.map(name => [name, name === 'Agent' ? agent : (TOOLS[name] ?? missing(name))]));
