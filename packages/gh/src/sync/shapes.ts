// GitHub's answers as the files in `.twilightfactory/`. The shapes are the dirsql tables' contract
// (packages/twilight-factory/src/store-tables/).

interface Author {
  kind?: string;
  login: string;
}

const login = (author: Author | null | undefined) => author?.login ?? '';
const isBot = (author: Author | null | undefined) => author?.kind === 'Bot';

const ISSUE = `
  kind: __typename databaseId number title body state stateReason url createdAt updatedAt closedAt author { kind: __typename login }
  labels(first: 30) { nodes { name } }
  parent { number }
  blockedBy(first: 20) { nodes { number state } }
  comments(last: 100) { nodes { databaseId body url createdAt updatedAt author { kind: __typename login } } }`;

const COMMENT = 'databaseId author { kind: __typename login } body url createdAt';

const PULL = `
  kind: __typename id databaseId number title body url author { kind: __typename login } headRefName baseRefName headRefOid
  headRepositoryOwner { login } state isDraft mergeable mergeStateStatus createdAt updatedAt closedAt mergedAt
  mergeCommit { oid }
  autoMergeRequest { enabledAt }
  labels(first: 30) { nodes { name } }
  closingIssuesReferences(first: 20) { nodes { number } }
  comments(last: 100) { nodes { ${COMMENT} } }
  reviewThreads(first: 30) { nodes { comments(first: 30) { nodes { ${COMMENT} path } } } }`;

export const itemField = (number: number) => `n${number}: issueOrPullRequest(number: ${number}) { ... on Issue { ${ISSUE} } ... on PullRequest { ${PULL} } }`;

export const OPEN_PULLS =
  'open: pullRequests(states: OPEN, first: 100) { nodes { number headRefOid mergeable mergeStateStatus isDraft autoMergeRequest { enabledAt } } }';

interface CommentNode {
  databaseId: number | null;
  author: Author | null;
  body: string;
  url: string;
  createdAt: string;
  updatedAt?: string;
  path?: string;
}

export interface IssueNode {
  kind: 'Issue';
  databaseId: number;
  number: number;
  title: string;
  body: string;
  state: 'OPEN' | 'CLOSED';
  stateReason: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  author: Author | null;
  labels: { nodes: { name: string }[] };
  parent: { number: number } | null;
  blockedBy: { nodes: { number: number; state: string }[] };
  comments: { nodes: CommentNode[] };
}

export interface PullNode {
  kind: 'PullRequest';
  id: string;
  databaseId: number;
  number: number;
  title: string;
  body: string;
  url: string;
  author: Author | null;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  headRepositoryOwner: { login: string } | null;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  mergeable: string;
  mergeStateStatus: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  mergeCommit: { oid: string } | null;
  autoMergeRequest: { enabledAt: string | null } | null;
  labels: { nodes: { name: string }[] };
  closingIssuesReferences: { nodes: { number: number }[] };
  comments: { nodes: CommentNode[] };
  reviewThreads: { nodes: { comments: { nodes: CommentNode[] } }[] };
}

export interface OpenPullNode {
  number: number;
  headRefOid: string;
  mergeable: string;
  mergeStateStatus: string | null;
  isDraft?: boolean;
  autoMergeRequest?: { enabledAt?: string | null } | null;
}

export const issueFile = (node: IssueNode) => {
  const blockers = node.blockedBy.nodes.filter(blocker => blocker.state === 'OPEN').map(blocker => blocker.number);
  return {
    number: node.number,
    id: node.databaseId,
    title: node.title,
    body: node.body,
    state: node.state.toLowerCase(),
    labels: node.labels.nodes.map(label => label.name),
    author: login(node.author),
    url: node.url,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    closedAt: node.closedAt,
    parent: node.parent?.number ?? null,
    blockedBy: blockers.length,
    blockers,
    stateReason: node.stateReason?.toLowerCase() ?? null,
    comments: node.comments.nodes
      .filter(comment => comment.databaseId !== null)
      .map(comment => ({
        issue: node.number,
        id: comment.databaseId,
        body: comment.body,
        author: login(comment.author),
        url: comment.url,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt ?? comment.createdAt,
        bot: isBot(comment.author),
      }))
      .sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
  };
};

export interface PullFile {
  path: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

const prComment = (kind: 'comment' | 'review', node: CommentNode) =>
  node.databaseId === null
    ? []
    : [
        {
          id: node.databaseId,
          kind,
          author: login(node.author),
          bot: isBot(node.author),
          body: node.body,
          url: node.url,
          createdAt: node.createdAt,
          ...(node.path === undefined ? {} : { path: node.path }),
        },
      ];

export const pullFile = (node: PullNode, files: PullFile[]) => ({
  number: node.number,
  nodeId: node.id,
  title: node.title,
  body: node.body,
  url: node.url,
  author: login(node.author),
  owner: node.headRepositoryOwner?.login ?? null,
  head: node.headRefName,
  base: node.baseRefName,
  headSha: node.headRefOid,
  state: node.state.toLowerCase(),
  draft: node.isDraft,
  autoMerge: node.autoMergeRequest !== null,
  autoMergeAt: node.autoMergeRequest?.enabledAt ?? null,
  labels: node.labels.nodes.map(label => label.name),
  mergeable: node.mergeable.toLowerCase(),
  createdAt: node.createdAt,
  updatedAt: node.updatedAt,
  closedAt: node.closedAt,
  mergedAt: node.mergedAt,
  mergeCommit: node.mergeCommit?.oid ?? null,
  fixes: [...new Set(node.closingIssuesReferences.nodes.map(issue => issue.number))],
  comments: [
    ...node.comments.nodes.flatMap(comment => prComment('comment', comment)),
    ...node.reviewThreads.nodes.flatMap(thread => thread.comments.nodes.flatMap(comment => prComment('review', comment))),
  ],
  files: node.state === 'OPEN' ? files : [],
});

export interface ListedFile {
  filename: string;
  additions: number;
  deletions: number;
  patch?: string;
}

export const listedFile = (file: ListedFile): PullFile => ({
  path: file.filename,
  additions: file.additions,
  deletions: file.deletions,
  patch: file.patch ?? null,
});

export interface ListedRun {
  id: number;
  name?: string | null;
  display_title: string;
  path: string;
  event?: string;
  head_branch: string | null;
  head_sha: string;
  status: string | null;
  conclusion: string | null;
  run_attempt?: number;
  pull_requests?: { number: number }[] | null;
  created_at: string;
  run_started_at?: string;
  updated_at?: string;
  html_url: string;
}

export const runFile = (run: ListedRun) => ({
  id: run.id,
  workflow: run.path.split('/').at(-1) ?? '',
  name: run.name ?? '',
  title: run.display_title,
  event: run.event ?? '',
  branch: run.head_branch ?? '',
  sha: run.head_sha,
  status: run.status ?? '',
  conclusion: run.conclusion,
  attempt: run.run_attempt ?? 1,
  pullRequests: (run.pull_requests ?? []).map(({ number }) => number),
  createdAt: run.created_at,
  startedAt: run.run_started_at ?? null,
  updatedAt: run.updated_at ?? null,
  url: run.html_url,
});

export type RunFile = ReturnType<typeof runFile> & { jobs?: unknown[] };

export interface ListedStatus {
  id: number | null;
  context: string;
  state: string;
  description: string | null;
  target_url: string | null;
  created_at: string;
}

export const statusOf = (status: ListedStatus) => ({
  id: status.id,
  context: status.context,
  state: status.state,
  description: status.description,
  url: status.target_url,
  createdAt: status.created_at,
});

export interface ListedCheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  output?: { title: string | null; summary: string | null };
}

export const checkRunOf = (run: ListedCheckRun) => ({
  id: run.id,
  name: run.name,
  status: run.status,
  conclusion: run.conclusion,
  title: run.output?.title ?? null,
  summary: run.output?.summary ?? null,
});

export interface ListedRelease {
  id: number;
  tag_name: string;
  name: string | null;
  target_commitish?: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  created_at: string;
  published_at: string | null;
}

export const releaseOf = (release: ListedRelease) => ({
  id: release.id,
  tag: release.tag_name,
  name: release.name,
  target: release.target_commitish ?? '',
  url: release.html_url,
  draft: release.draft,
  prerelease: release.prerelease,
  createdAt: release.created_at,
  publishedAt: release.published_at,
});
