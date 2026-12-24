import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mainRun, storedIssue } from './store.ts';
import { openPull, trainRun, trainRules } from './train.ts';
import { git } from './train-git.ts';
import { transcript, turn } from './transcripts.ts';

const RIDERS = 3;
const MINUTE_S = 60;
const DAY_MS = 86_400_000;
// The size of a tool's result, which is most of what a transcript holds.
const RESULT_BYTES = 20_000;
const TURNS = 100;

const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;

// Lands `trains` trains of three pull requests each on main over the last ten days, then builds one more, still open.
// Returns main's head, the open train's and each pull request's own commit.
const landTrains = (cwd: string, trains: number) => {
  let clock = Math.floor((Date.now() - 10 * DAY_MS) / 1000);
  let mark = 0;
  const marks: string[] = [];
  const commit = (ref: string, message: string, rest: string) => {
    clock += MINUTE_S;
    mark += 1;
    marks.push(
      `commit ${ref}\nmark :${mark}\ncommitter tf <tf@example.com> ${clock} +0000\n${data(message)}${rest}\n`,
    );
    return `:${mark}`;
  };
  const riders: string[] = [];
  let main = git(cwd, 'rev-parse', 'HEAD');
  const build = (train: number) => {
    let head = main;
    for (let rider = 1; rider <= RIDERS; rider += 1) {
      const number = train * 10 + rider;
      const own = commit(
        `refs/remotes/origin/issue-${number}`,
        `Change ${number}`,
        `from ${main}\nM 644 inline file-${number}.txt\n${data(String(number))}`,
      );
      riders.push(own);
      head = commit(
        'refs/remotes/origin/train',
        `Train: pull request #${number} from issue-${number}`,
        `from ${head}\nmerge ${own}\nM 644 inline file-${number}.txt\n${data(String(number))}`,
      );
    }
    return head;
  };
  for (let train = 1; train <= trains; train += 1) {
    const head = build(train);
    main = commit(
      'refs/remotes/origin/main',
      `Merge pull request #${train * 10} from thekevinbot/train`,
      `from ${main}\nmerge ${head}\n`,
    );
  }
  const open = build(trains + 1);
  const marksFile = path.join(cwd, '.git', 'marks');
  execFileSync(
    'git',
    ['fast-import', '--quiet', '--force', `--export-marks=${marksFile}`],
    { cwd, input: marks.join('') },
  );
  const shas = new Map(
    readFileSync(marksFile, 'utf8')
      .trim()
      .split('\n')
      .map(line => line.split(' ') as [string, string]),
  );
  const sha = (name: string) => shas.get(name) ?? '';
  git(cwd, 'reset', '-q', '--hard', 'origin/main');
  return { main: sha(main), train: sha(open), riders: riders.map(sha) };
};

// One review flag on each of `commits`, half about its pull request.
const flag = (cwd: string, commits: string[]) => {
  for (const [index, commit] of commits.entries()) {
    const dir = path.join(
      cwd,
      '.tf/review',
      index.toString(16).padStart(8, '0'),
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'comment.toml'),
      `target = "${index % 2 === 0 ? 'pr' : 'commit'}"\ncommit = "${commit}"\nlevel = ${index % 5}\ncomment = "Flag ${index}."\nsource = "issue #${index + 1}"\ncreated = 2026-12-09T11:30:00Z\n`,
    );
  }
};

// `count` agents of two megabytes each, all from yesterday.
const agents = (config: string, cwd: string, count: number) => {
  const at = new Date(Date.now() - DAY_MS).toISOString();
  const result = {
    type: 'user',
    timestamp: at,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', content: 'x'.repeat(RESULT_BYTES) }],
    },
  };
  for (let agent = 1; agent <= count; agent += 1) {
    transcript(
      config,
      cwd,
      `issue #${agent}`,
      at,
      Array.from({ length: TURNS }, (_, index) => [
        turn(`msg_${agent}_${index}`, at),
        result,
      ]).flat(),
    );
  }
};

// Fills `cwd` with a month of tf's work: 200 landed trains, 600 review flags, 150 agents' transcripts and 40 open
// issues, with a train in flight. Returns the sync's files for it.
export const busyMonth = async (cwd: string, config: string, repo: string) => {
  const { main, train, riders } = landTrains(cwd, 200);
  flag(cwd, riders.slice(0, 600));
  agents(config, cwd, 150);
  await writeFile(
    path.join(cwd, '.twilightfactory.toml'),
    'merge = "train"\n\n[review.server]\nport = 0\n',
  );
  const open = [
    ...riders.slice(600).map((sha, index) => ({
      number: 2011 + index,
      head: `issue-${2011 + index}`,
      sha,
    })),
    { number: 2020, head: 'train', sha: train },
  ];
  return {
    ...trainRules,
    'main.json': { branch: 'main', sha: main },
    'runs/1.json': mainRun(1, main),
    [`statuses/${main}.json`]: { sha: main, statuses: [] },
    'runs/9.json': trainRun(repo, 9, 'train', train, {
      status: 'in_progress',
      conclusion: null,
    }),
    'merge-states.json': {
      pullRequests: open.map(({ number, sha }) => ({
        number,
        head: sha,
        mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
      })),
    },
    ...Object.fromEntries(
      open.map(({ number, head, sha }) => [
        `pull-requests/${number}.json`,
        openPull(repo, number, head, sha, { autoMerge: head === 'train' }),
      ]),
    ),
    ...Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [
        `issues/${3001 + index}.json`,
        storedIssue(repo, 3001 + index),
      ]),
    ),
  };
};

export const configDir = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tf-claude-'));
  await mkdir(path.join(dir, 'projects'));
  return dir;
};
