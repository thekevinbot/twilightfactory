import * as gh from 'twilight-gh';
import { sayChanged } from './changed-lines.js';
import { closeSuperseded } from './superseded.js';
import { agentIssues } from './agent-worktree.js';
import { watchCode } from './code-version.js';
import { agentPrompt } from './agent-prompt.js';
import { journalRequests } from './agent-requests.js';
import { tfCore } from './core.js';
import { type IssueQuery, issueBackend } from './issue-backend.js';
import { afterFirstSync } from './store-events.js';
import { orMissing } from './missing.js';
import { storedQueue } from './pull-request-files.js';
import { storedMainVerdicts } from './actions-runs.js';
import { PAUSED } from './rate-limit.js';
import { cutOffered, dispatch, report } from './state.js';
import { database, onRowChange } from './dirsql.js';
import { releaseOffer } from './release-offer.js';
import { ran } from './machine-runs.js';
import { tickLines } from './tick-lines.js';
import { foundToken } from './token.js';
import { afterPullRunning } from './worktrees.js';
import { githubRepo } from './github-repo.js';

const HOUR = 60 * 60 * 1000;

// The token's rate limit is shared with every agent, so the journal shows what tf's own share goes to (#1114).
// The loop restarts on every merge, so the counts also print on exit and at the limit, or they'd never print (#1140).
const logCalls = (when: string, onError: (error: unknown) => void) =>
  foundToken().then(token => {
    // Signed out, tf has made no calls.
    if (!token) {
      return;
    }
    const { pr, issue, run, graphql, other } = gh.takeCalls(token);
    process.stdout.write(`github calls: ${when}: pr ${pr}, issue ${issue}, run ${run}, graphql ${graphql}, other ${other}\n`);
    const routes = gh.takeRoutes(token);
    if (routes.length > 0) {
      const spent = routes.map(([route, count]) => [route, count].join(' ')).join(', ');
      process.stdout.write(`github calls by route: ${when}: ${spent}\n`);
    }
  }, onError);

// The tables the pane's state reads (store-snapshot.ts). A burst of row events, such as the first fill, prints one line.
const PANE_TABLES = new Set([
  'issues',
  'issue_comments',
  'pull_requests',
  'pull_request_fixes',
  'pull_request_comments',
  'merge_states',
  'runs',
  'check_runs',
  'agents',
  'main',
  'releases',
  'releases_copied',
  'release_since',
  'sync',
]);
const COALESCE_MS = 10;

const onPaneRows = (cwd: string, write: () => void) => {
  let waiting: NodeJS.Timeout | undefined;
  return onRowChange(database(cwd), ({ table }) => {
    if (waiting || !PANE_TABLES.has(table ?? '')) {
      return;
    }
    waiting = setTimeout(() => {
      waiting = undefined;
      write();
    }, COALESCE_MS);
  });
};

// The loop's machines and the reads that go through its GitHub client. run.ts loads this once its socket listens (#3659).
export const loopCore = (
  cwd: string,
  { ticks, onError, printNotice }: { ticks: boolean; onError: (error: unknown) => void; printNotice: (text: string) => void },
) => {
  const last = new Map<string, string>();
  const print = (kind: string, text: string | undefined) => {
    if (last.get(kind) === text) {
      return;
    }
    last.set(kind, text ?? '');
    if (text === undefined) {
      return;
    }
    const line = `${kind}: ${text}`;
    if (kind === 'main') {
      sayChanged(line);
    } else {
      process.stdout.write(`${line}\n`);
    }
  };
  onPaneRows(cwd, () => sayChanged('changed: issues'));
  // No machine runs when the mod starts or ends an agent, so the system stream reads its culprits' agents again (#2870).
  onRowChange(database(cwd), ({ table }) => {
    if (table === 'agents') {
      ran();
    }
  });
  const core = tfCore({
    cwd,
    agentRequests: journalRequests(line => process.stdout.write(line)),
    ...tickLines(ticks),
    // The pane reads the release on offer on its next refresh, which a `changed:` line starts.
    releasesChanged: () => sayChanged('changed: releases'),
    screen: {
      signIn: verification => {
        // The mod reads again on this, and starts the sync, which needs the token.
        if (!verification && last.get('notice')) {
          sayChanged('changed: sign-in');
        }
        print('notice', verification && `sign in to GitHub: enter ${verification.userCode} at ${verification.verificationUri}`);
      },
      state: (text, running) => {
        if (text.startsWith(PAUSED) && !last.get('main')?.startsWith(PAUSED)) {
          void logCalls('at rate limit', onError);
        }
        print('main', running ? `${text} (${running} run in progress)` : text);
      },
      warn: warning => print('warning', warning),
      notify: text => process.stdout.write(`${text}\n`),
    },
    agents: {
      tend: async (token, repo) => {
        const found = await agentIssues(cwd).catch((error: unknown) => {
          onError(error);
          return [];
        });
        await closeSuperseded(
          cwd,
          gh.client(token, {}, { background: true }),
          repo,
          found.map(({ issue }) => issue),
        ).catch(onError);
      },
    },
  });
  const reads = {
    state: async () => (await import('./store-snapshot.js')).storeSnapshot(cwd, await githubRepo(cwd)),
    status: async () => {
      const signedIn = await core.gitHub();
      await afterFirstSync(cwd);
      return report(signedIn, cwd);
    },
    issue: async (number: number) => orMissing(`issue #${number}`, async () => issueBackend(await core.heldGitHub('first'), cwd).show(number)),
    issues: async (query: IssueQuery) => ({ issues: await issueBackend(await core.heldGitHub('first'), cwd).list(query) }),
    prompt: async (kind: 'issue' | 'pr', number: number) => {
      const repo = await githubRepo(cwd);
      return { prompt: await orMissing(`${kind === 'pr' ? 'pull request' : 'issue'} #${number}`, () => agentPrompt(repo, kind, number, cwd)) };
    },
    test: async (sha: string, args: string[]) => {
      const [{ testRemotely }, { github, repo }, events] = await Promise.all([import('./test-run.js'), core.gitHub(), core.testEvents()]);
      return testRemotely({ cwd, github, repo, events }, sha, args);
    },
    start: async (number: number, started = false) => {
      await (await import('./claim.js')).claim(cwd, number, async () => core.gitHub(), started);
      return { number };
    },
    icebox: async (number: number, on: boolean) => {
      const { github, repo } = await core.gitHub();
      await (on ? gh.addLabel : gh.removeLabel)(github, repo, number, gh.ICEBOX_LABEL);
      return { number, iceboxed: on };
    },
    close: async (number: number, pullRequests: number[]) => {
      await (await import('./close.js')).closeIssue(cwd, number, pullRequests, async () => core.gitHub());
      return { number };
    },
    release: async (sha: string) => ({ message: await cutOffered(sha, await releaseOffer(cwd), await core.gitHub()) }),
    settingChanged: async () => {
      core.tickIssues();
      return {};
    },
    runAgent: async (name: string) => {
      const answer = await (await import('./scheduled-agents.js')).requestScheduledRun(cwd, name);
      void core.machines.scheduled();
      return answer;
    },
    startTrain: async (pulls: number[]) => {
      await (await import('./train-ask.js')).askForTrain(cwd, pulls);
      void core.machines.train();
      return { asked: true };
    },
    fork: async (number: number) => {
      const [{ forkTrain }, { github, repo }] = await Promise.all([import('./train.js'), core.gitHub()]);
      await forkTrain({ cwd, github, repo }, number);
      return { number };
    },
    dispatch: async (kind: 'plain' | 'measured') => {
      await dispatch(cwd, kind);
      return { kind };
    },
    system: async () => {
      const { repo, main, trainRun } = await core.heldGitHub('first');
      // Open issues by the status tf's pane shows them in, from the same store read (#2534).
      const issues = async () => {
        const { issues: listed } = await (await import('./store-snapshot.js')).storeSnapshot(cwd, repo);
        return listed.filter(({ state }) => state === 'open').map(({ status }) => status);
      };
      return (await import('./system-view.js')).systemView(cwd, main, trainRun, issues);
    },
    failing: async (since: string) => {
      const { dayStart, failingSpells } = await import('./failing.js');
      return failingSpells(await storedMainVerdicts(cwd, dayStart(since)), since);
    },
    analytics: async () => {
      // Four weeks of merges at their own minute, so the charts zoom out to weeks; the tables and agent starts keep their week (#3214, #3219).
      const [{ throughput, daysAgo }, { bugIssues, issueOpenings }] = await Promise.all([import('./throughput.js'), import('./issue-files.js')]);
      const filed = async () => (await import('./filed.js')).issuesFiled(cwd, `${daysAgo(27)}T00:00:00Z`);
      const [{ days, merges, agents, bugs, tokens }, queue, issues] = await Promise.all([
        Promise.all([issueOpenings(cwd).catch(() => ({})), bugIssues(cwd)]).then(([openings, found]) =>
          throughput(cwd, daysAgo(27), openings, found, daysAgo(6)),
        ),
        storedQueue(cwd, new Date(`${daysAgo(27)}T00:00:00`).toISOString()).catch((error: unknown) => {
          onError(error);
          return [];
        }),
        filed().catch((error: unknown) => {
          onError(error);
          return [];
        }),
      ]);
      const week = new Date(`${daysAgo(6)}T00:00:00`).toISOString();
      return {
        throughput: days.filter(({ day }) => day >= daysAgo(6)),
        events: merges.map(({ at, lines, issue, leadMinutes }) => ({ at, lines, issue, leadMinutes })),
        queue,
        agents: agents
          .map(({ target, starts, restarts, at }) => {
            const inWeek = at.filter(time => time >= week);
            const firstInWeek = starts > restarts && at[0] !== undefined && at[0] >= week;
            return { target, starts: inWeek.length, restarts: inWeek.length - (firstInWeek ? 1 : 0), at: inWeek };
          })
          .filter(({ starts }) => starts > 0)
          .sort((a, b) => b.starts - a.starts || a.target.localeCompare(b.target, 'en', { numeric: true })),
        bugs: bugs.filter(({ day }) => day >= daysAgo(6)),
        tokens,
        filed: issues,
      };
    },
  };
  setInterval(() => void logCalls('last hour', onError), HOUR).unref();
  // The loop exits on new code, and the mod starts it again.
  let exiting = false;
  // Exiting mid-build would kill after_pull with the loop and leave a half-built dist to start on (#1174).
  watchCode(async () => {
    if (exiting || afterPullRunning()) {
      return;
    }
    exiting = true;
    process.stdout.write('tf: exiting: its code changed\n');
    await logCalls('at exit', onError);
    // biome-ignore lint/nursery/noProcessExit: the loop's timers never end, and exiting is how it restarts on new code.
    process.exit(0);
  });
  void import('./test-run.js').then(({ deleteEndedTestRefs }) => deleteEndedTestRefs(cwd)).catch(onError);
  void core.show();
  void core.start({ closed: { onNotice: printNotice, onBuilt: () => undefined }, onError });
  return reads;
};
