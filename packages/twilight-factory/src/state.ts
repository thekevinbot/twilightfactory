import * as gh from 'twilight-gh';
import { loadConfig } from './config.js';
import { type Input, readState } from './current-state.js';
import { isNotFound } from './missing.js';
import { githubRepo } from './github-repo.js';
import { isDue, releaseTag } from './release.js';
import { latestReleaseTag } from './release-files.js';
import { appConfigFile, githubToken } from './token.js';
import { type Blockers, listedIssue } from './pane-issues.js';
export type { Refusal } from './refusals.js';

const signIn = () =>
  githubToken(({ userCode, verificationUri }) => {
    process.stderr.write(`sign in to GitHub: enter ${userCode} at ${verificationUri}\n`);
  });

// The mod gives up on a read after 30s, so a stalled answer gets 8s before it is asked again (#836), and all of a
// command's requests together get 20s, leaving the rest for startup, sign-in and git (#838).
const STALL_MS = 8000;
const BUDGET_MS = 20_000;

export const signedIn = async (cwd: string) => ({
  github: gh.client(await signIn(), {}, { paced: false, timeout: STALL_MS, budget: BUDGET_MS }),
  repo: await githubRepo(cwd),
});

type GitHub = ReturnType<typeof gh.client>;

// Only tf's loop reads the state, with its own client (#1158, #1159).
export interface SignedIn {
  github: GitHub;
  repo: string;
  main?: Input;
  blockers?: Blockers;
}

// Dispatched like tf's own runs, so the state machine sees an ordinary run.
export const dispatch = async (cwd: string, kind: gh.Kind) => {
  const token = await signIn();
  const app = await gh.readAppConfig(appConfigFile());
  await gh.startRun(gh.dispatchClient(token, app), await githubRepo(cwd), kind);
};

// Without its own read held, the issue's row in a list the loop read stands in, with the comments the loop read.
const listedDetail = async (github: GitHub, repo: string, number: number): Promise<gh.IssueDetail> => {
  const [listed, comments] = await Promise.all([listedIssue(github, repo, number), gh.authoredIssueComments(github, repo, number).catch(() => [])]);
  if (!listed) {
    throw new Error(`#${number} is not in what tf's loop has read`);
  }
  return {
    number,
    title: listed.title,
    url: listed.html_url,
    state: listed.state === 'closed' ? 'closed' : 'open',
    stateReason: listed.state_reason ?? undefined,
    author: listed.user?.login ?? '',
    labels: listed.labels.map(label => (typeof label === 'string' ? label : (label.name ?? ''))).filter(Boolean),
    body: listed.body ?? '',
    comments,
  };
};

// One issue with its body, its comments and the pull request its tabs draw, for a screen that isn't tf's own
// to drill into. The loop answers it from what its reads hold (#1391).
export const drillIssue = async ({ github, repo }: SignedIn, number: number, cwd: string) => {
  const [detail, pullRequest] = await Promise.all([
    gh.issueDetail(github, repo, number).catch((error: unknown) => (isNotFound(error) ? Promise.reject(error) : listedDetail(github, repo, number))),
    gh
      .issuePullRequest(github, repo, number)
      .then(async found => found && { ...found, ...(await (await import('./pull-request-files.js')).storedDiff(cwd, found.number)) })
      .catch(() => undefined),
  ]);
  return { ...detail, pullRequest };
};

export const trainsOn = (cwd: string) =>
  loadConfig(cwd).then(
    ({ merge }) => merge === 'train',
    () => false,
  );

// The release the button offers, cut only while it is still the one offered: main may have moved since. Only the loop
// reads the store's releases and runs (#1474, #3397), so the review site's button cuts it there.
export const cutRelease = async (cwd: string, sha: string, connect: () => Promise<{ github: GitHub; repo: string }>, timedOut?: gh.TimedOut) => {
  const { github, repo } = await connect();
  const candidate = await gh.releaseCandidate(github, repo, () => latestReleaseTag(cwd), undefined, undefined, await trainsOn(cwd), timedOut);
  if (!isDue(candidate) || candidate.sha !== sha) {
    throw new Error(`no release due at ${sha.slice(0, 7)}`);
  }
  const tag = releaseTag(sha);
  return `released ${tag} ${await gh.createRelease(github, repo, tag, sha)}`;
};

// `tf release` cuts what the loop offers, with its own client, so the release goes out from the command that asked.
export const cutOffered = async (cwd: string, sha: string, offered: unknown, connect: typeof signedIn = signedIn) => {
  const { due, sha: at } = (offered ?? {}) as { due?: unknown; sha?: unknown };
  if (due !== true || at !== sha) {
    throw new Error(`no release due at ${sha.slice(0, 7)}`);
  }
  const { github, repo } = await connect(cwd);
  const tag = releaseTag(sha);
  return `released ${tag} ${await gh.createRelease(github, repo, tag, sha)}`;
};

export const section = (title: string, lines: string[]) => (lines.length > 0 ? [`${title}:`, ...lines.map(line => `  ${line}`)] : [`${title}: none`]);

// Everything at once for a status question, as lines for a chat to read.
export const report = async ({ github, repo, main: inputs }: SignedIn) => {
  const [main, issues, pullRequests, runs] = await Promise.all([
    readState(github, repo, inputs),
    gh.openIssues(github, repo),
    gh.pullRequestSummaries(github, repo),
    gh.recentRuns(github, repo),
  ]);
  const running = main.running ? ` (${main.running} run in progress)` : '';
  const fixing = main.fixing && main.fixing.length > 0 ? ` (fixing #${main.fixing.join(' #')})` : '';
  return [
    `State: ${main.state}${running}${fixing}`,
    ...section('Open issues', issues.map(gh.issueLine)),
    ...section('Pull requests', pullRequests.map(gh.pullRequestLine)),
    ...section(`${gh.WORKFLOW} runs on main`, runs.map(gh.runLine)),
  ];
};
