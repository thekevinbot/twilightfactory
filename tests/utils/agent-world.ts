import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { type claudePerTest, openIssue, repo } from './claude.ts';
import { answerModel } from './model.ts';
import { checkout } from './repo.ts';
import { type Files, filesAt } from './store.ts';
import { git } from './train-git.ts';
import { timeLeft } from './until.ts';

export const issue91 = (labels: string[] = []) =>
  openIssue(91, 'Fix the thing', {
    body: 'The widget breaks on empty input.',
    labels,
  });

export const worktreeOf = (cwd: string, issue: number) =>
  path.join(cwd, `.worktrees/issue-${issue}`);

export const stateFileOf = (cwd: string, issue: number) =>
  path.join(worktreeOf(cwd, issue), '.state/agent/agent.json');

// One commit on main, with `files` in the store when Claude Code opens.
export const storedWorld = (files: Files) => async () => {
  const made = await checkout(repo);
  return { ...made, files: filesAt(files, made.sha) };
};

// #91 is open and unclaimed. Origin is a bare repository on disk, so tf can push to it, and #91's worktree holds the
// commit its agent delivers.
export const agentWorld = async () => {
  const made = await checkout(repo);
  const root = await mkdtemp(path.join(tmpdir(), 'tf-origin-'));
  const origin = path.join(root, 'github.com', `${repo}.git`);
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(made.cwd, 'remote', 'set-url', 'origin', origin);
  git(made.cwd, 'push', '-q', 'origin', 'HEAD:main');
  const dir = worktreeOf(made.cwd, 91);
  git(made.cwd, 'worktree', 'add', '-q', dir, '-b', 'issue-91');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'fix');
  return { ...made, files: issue91() };
};

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

// How many times the model was asked something with `text` in it.
export const asked = async ({ github }: Claude, text: string) =>
  (await github.requests()).filter(
    ({ absoluteUrl, body }) =>
      absoluteUrl.includes('/v1/messages') && body.includes(text),
  ).length;

const TASK = 'Work on issue #91';

// For a hook: claims #91 and returns once its agent is at work. It reads a file over and over until `agentAnswers`.
export const agentAtWork = async (claude: Claude) => {
  const { cwd, github, seed } = claude;
  await answerModel(
    github.token,
    { has: TASK },
    { tool: 'Read', input: { file_path: stateFileOf(cwd, 91) } },
  );
  await seed(issue91(['claim']));
  await vi.waitFor(
    async () => {
      if ((await asked(claude, TASK)) < 2) {
        throw new Error('the agent is not at work');
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );
};

export const agentAnswers = ({ github }: Claude) =>
  answerModel(github.token, { has: TASK }, 'Done.');

const packaged = fileURLToPath(
  new URL('../../packages/twilight-factory', import.meta.url),
);

// tf's mod beside a CLI that runs `before` and then is tf's own, for a tf that misbehaves in one way.
export const modWithCli = (before: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-mod-cli-'));
  cpSync(path.join(packaged, 'mod'), path.join(dir, 'mod'), {
    recursive: true,
  });
  mkdirSync(path.join(dir, 'dist'));
  writeFileSync(
    path.join(dir, 'dist/cli.js'),
    `${before}\nawait import(${JSON.stringify(path.join(packaged, 'dist/cli.js'))});\n`,
  );
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  return path.join(dir, 'mod');
};
