import { runFile } from './run-file.js';

// Git's answers about commits named by their full ids, which never change: each is asked of git once and kept in memory,
// the newest KEPT of them. A view of twelve trains asked the same dozens on every change (#3396).
const KEPT = 5000;
const SHA = '[0-9a-f]{40}';
const FIXED = new RegExp(`^(?:-.*|${SHA}(?:\\.{2,3}${SHA})?)$`);

const known = new Map<string, Promise<string>>();

const ask = async (cwd: string, args: string[]) => (await runFile('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();

// Runs a git command that only reads. One that names a ref or a short id is asked of git every time.
export const commitGit = (cwd: string, command: string, ...args: string[]): Promise<string> => {
  if (args.some(arg => !FIXED.test(arg))) {
    return ask(cwd, [command, ...args]);
  }
  const key = [cwd, command, ...args].join('\0');
  const kept = known.get(key);
  if (kept) {
    return kept;
  }
  const asked = ask(cwd, [command, ...args]);
  known.set(key, asked);
  asked.catch((error: { code?: unknown }) => {
    // 1 is git's "no". Anything else failed, as for a commit not fetched yet, and may succeed later.
    if (error.code !== 1) {
      known.delete(key);
    }
  });
  const [oldest] = known.keys();
  if (known.size > KEPT && oldest !== undefined) {
    known.delete(oldest);
  }
  return asked;
};

// Origin's branches as last fetched, each with its head commit, in one git process.
export const originHeads = async (cwd: string): Promise<Map<string, string>> => {
  // biome-ignore lint/security/noSecrets: a git format, not a secret.
  const listed = await ask(cwd, ['for-each-ref', '--format=%(objectname) %(refname:lstrip=3)', 'refs/remotes/origin']);
  return new Map(
    listed
      .split('\n')
      .filter(Boolean)
      .map(line => [line.slice(line.indexOf(' ') + 1), line.slice(0, line.indexOf(' '))]),
  );
};
