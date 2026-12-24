import * as gh from 'twilight-gh/conventions';
import { processAlive } from './agent-requests.js';
import type { AgentRow } from './agent-table.js';
import { agentWorktree, commitsAhead } from './agent-worktree.js';
import { storedProgress } from './check-run-files.js';
import { loadConfig } from './config.js';
import { database } from './dirsql.js';
import { ASKED, type IssueMarks, issueState, noMarks, stateIcon } from './issue-marks.js';
import type { MainState } from './current-state.js';
import { mainLabel, warnings } from './main-label.js';
import { message } from './messages.js';
import type { IssueStatus } from './pane-issues.js';
import { failingLine, pausedLine } from './rate-limit.js';
import { releaseOffer } from './release-offer.js';
import { refusalsOf } from './refusals.js';
import { numbers } from './store-rows.js';
import { behindOrigin } from './worktrees.js';

// The pane's snapshot from tf's local copy of GitHub alone (#3273): no read of GitHub on the pane's path.

type Row = Record<string, unknown>;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const labelsOf = (row: Row): string[] => {
  try {
    const parsed = JSON.parse(text(row.labels) || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

const TF_MARKER = /^<!-- tf:.*-->$/;

// `green` is the last run that passed, whose length a running one's clock runs against.
const mainState = async (cwd: string, run: Row | undefined, green: Row | undefined, fixing: number[]): Promise<MainState> => {
  if (!run) {
    return { state: 'GO', fixing };
  }
  if (run.status !== 'completed') {
    const typical = green && (Date.parse(text(green.ended)) - Date.parse(text(green.started))) / 1000;
    return {
      state: 'STOP',
      running: 'plain',
      started: text(run.started) || undefined,
      typical: typical || undefined,
      progress: await storedProgress(cwd, text(run.sha)),
      fixing,
    };
  }
  const failing = run.conclusion !== 'success';
  return { state: 'STOP', fixing, lastRun: Number(run.id), ...(failing ? { failing: true as const } : {}) };
};

const QUERIES = [
  // The closed sub-issues of an open epic too, which its row counts and can show (#1834).
  "SELECT number, title, url, state, state_reason, labels, parent, blocked_by, blockers FROM issues WHERE state = 'open' OR parent IN (SELECT number FROM issues WHERE state = 'open') ORDER BY number DESC",
  "SELECT fixes.pull_request, fixes.issue FROM pull_request_fixes AS fixes JOIN pull_requests ON pull_requests.number = fixes.pull_request WHERE pull_requests.state = 'open'",
  "SELECT pull_requests.number, draft, pull_requests.mergeable, auto_merge, merge_state_status, blocked_since FROM pull_requests LEFT JOIN merge_states ON merge_states.number = pull_requests.number AND merge_states.head = pull_requests.head_sha WHERE state = 'open'",
  'SELECT worktree, kind, state, pid, refusal, starting FROM agents',
  "SELECT id, sha, status, conclusion, started FROM runs WHERE workflow = 'tests.yml' AND branch = 'main' ORDER BY id DESC LIMIT 1",
  "SELECT started, ended FROM runs WHERE workflow = 'tests.yml' AND branch = 'main' AND conclusion = 'success' ORDER BY id DESC LIMIT 1",
  // On an issue, or on an open pull request that closes it.
  "SELECT issue, NULL AS pull_request, body, created_at FROM issue_comments WHERE body LIKE '%<!-- tf:%' UNION ALL SELECT fixes.issue, fixes.pull_request, comments.body, comments.created_at FROM pull_request_comments AS comments JOIN pull_request_fixes AS fixes ON fixes.pull_request = comments.pull_request JOIN pull_requests ON pull_requests.number = comments.pull_request WHERE pull_requests.state = 'open' AND comments.kind = 'comment' AND comments.body LIKE '%<!-- tf:%' ORDER BY created_at DESC",
  'SELECT paused_until, failing_since, failure FROM sync',
];

// While GitHub's rate limit is spent, or it fails tf's reads, nothing in the store moves, so the row says that instead of
// main's state (#594).
const pause = (sync: Row | undefined) => {
  const reset = new Date(text(sync?.paused_until));
  if (reset.getTime() > Date.now()) {
    return { error: pausedLine({ reset }) };
  }
  const since = text(sync?.failing_since);
  return since ? { error: failingLine(new Date(since)), failureDetail: text(sync?.failure) } : {};
};

const reviewMarks = (marks: IssueMarks, fixes: Row[], pulls: Row[]) => {
  const closers = new Map<number, number[]>();
  const conflicted = new Set(pulls.filter(pr => pr.mergeable === 'conflicting' && pr.draft !== 1).map(pr => Number(pr.number)));
  const stuck = new Set(
    pulls
      .filter(
        pr => pr.auto_merge === 1 && pr.draft !== 1 && pr.merge_state_status === 'BLOCKED' && gh.isStuck({ blockedSince: text(pr.blocked_since) || undefined }),
      )
      .map(pr => Number(pr.number)),
  );
  for (const { pull_request: pr, issue } of fixes) {
    marks.inReview.add(Number(issue));
    closers.set(Number(issue), [...(closers.get(Number(issue)) ?? []), Number(pr)]);
    if (conflicted.has(Number(pr))) {
      marks.conflicted.add(Number(issue));
    }
    if (stuck.has(Number(pr))) {
      marks.stuck.add(Number(issue));
    }
  }
  return closers;
};

// An issue agent that works, or that finished with commits no pull request carries yet (#1316).
const agentMarks = async (cwd: string, marks: IssueMarks, agents: Row[]) => {
  await Promise.all(
    agents.map(async agent => {
      const number = Number(/^issue-(?<number>\d+)$/.exec(text(agent.worktree))?.groups?.number);
      if (agent.kind !== 'agent' || !number) {
        return;
      }
      if (agent.state === 'working' && processAlive(agent.pid === null ? undefined : Number(agent.pid))) {
        marks.working.add(number);
      } else if (agent.state === 'complete' && !marks.inReview.has(number) && (await commitsAhead(await agentWorktree(cwd, text(agent.worktree)))) > 0) {
        marks.delivering.add(number);
      }
    }),
  );
};

// The newest tf comment's first line on each issue or its pull request, and the issues tf asked Kevin about.
const commentMarks = (marks: IssueMarks, comments: Row[]) => {
  const notes = new Map<number, string>();
  for (const comment of comments) {
    const lines = text(comment.body)
      .split(/\r?\n/)
      .map(line => line.trim());
    const issue = Number(comment.issue);
    const pr = comment.pull_request;
    if (pr === null && lines.includes(ASKED)) {
      marks.asking.add(issue);
    }
    if (!notes.has(issue) && lines.some(line => TF_MARKER.test(line))) {
      const note = lines.find(Boolean) ?? '';
      notes.set(issue, pr === null ? note : `#${pr} ${note}`);
    }
  }
  return notes;
};

const isOpen = (row: Row) => row.state === 'open';
const isSub = (row: Row) => row.parent !== null && row.parent !== undefined;

const tree = <T extends IssueStatus>(issues: Row[], withRow: (listed: IssueStatus) => T) => {
  const children = new Map<number, Row[]>();
  for (const row of issues) {
    if (!isSub(row)) {
      continue;
    }
    children.set(Number(row.parent), [row, ...(children.get(Number(row.parent)) ?? [])]);
  }
  const iced = (row: Row) => labelsOf(row).includes(gh.ICEBOX_LABEL);
  const status = (row: Row): IssueStatus => ({
    number: Number(row.number),
    title: text(row.title),
    url: text(row.url),
    state: isOpen(row) ? 'open' : 'closed',
    ...(row.state_reason ? { stateReason: text(row.state_reason) } : {}),
    ...(isOpen(row) && Number(row.blocked_by) > 0 ? { blocked: true as const, blockedBy: numbers(row.blockers) } : {}),
    ...(iced(row) ? { iceboxed: true as const } : {}),
  });
  const nest = (row: Row): T => {
    const subs = children.get(Number(row.number)) ?? [];
    if (subs.length === 0) {
      return withRow(status(row));
    }
    const progress = { done: subs.filter(sub => !isOpen(sub)).length, total: subs.length };
    return withRow({ ...status(row), progress, subIssues: subs.map(nest) });
  };
  const open = new Set(issues.filter(isOpen).map(row => Number(row.number)));
  const top = issues.filter(row => isOpen(row) && !(isSub(row) && open.has(Number(row.parent))));
  return { issues: top.filter(row => !iced(row)).map(nest), iceboxed: top.filter(iced).map(nest) };
};

export const storeSnapshot = async (cwd: string, repo: string) => {
  const db = database(cwd);
  await db.ready;
  const [[issues, fixes, pulls, agents, runs, greens, comments, syncs], release, behind, configWarning] = await Promise.all([
    Promise.all(QUERIES.map(sql => db.query(sql))) as Promise<Row[][]>,
    releaseOffer(cwd),
    behindOrigin(cwd),
    // A config that can't be read is a warning too, so the list stays up while it is fixed.
    loadConfig(cwd).then(({ warning }) => warning, message),
  ]);
  const marks: IssueMarks = noMarks();
  const closers = reviewMarks(marks, fixes ?? [], pulls ?? []);
  await agentMarks(cwd, marks, agents ?? []);
  const refusals = refusalsOf((agents ?? []) as unknown as AgentRow[]);
  const notes = commentMarks(marks, comments ?? []);
  const withRow = (listed: IssueStatus) =>
    Object.assign(listed, {
      pullRequests: closers.get(listed.number) ?? [],
      icon: stateIcon(listed, marks),
      status: issueState(listed, marks),
      note: notes.get(listed.number),
      ...(marks.asking.has(listed.number) ? { asking: true as const } : {}),
      ...(refusals.has(listed.number) ? { refusal: refusals.get(listed.number) } : {}),
    });
  const fixing = (issues ?? []).filter(row => isOpen(row) && labelsOf(row).includes(gh.RED_LABEL)).map(row => Number(row.number));
  const main = await mainState(cwd, runs?.[0], greens?.[0], fixing);
  return {
    repo,
    main: { ...main, ...mainLabel(main) },
    warnings: warnings(behind, configWarning),
    release,
    ...pause(syncs?.[0]),
    ...tree(issues ?? [], withRow),
  };
};
