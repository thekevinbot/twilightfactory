export interface PullRequestRecordComment {
  id: number;
  kind: 'comment' | 'review';
  author: string;
  body: string;
  url: string;
  createdAt: string;
  // The file a review comment is on.
  path?: string;
}

// One file a pull request changes. GitHub leaves out a binary or very large file's patch.
export interface PullRequestRecordFile {
  path: string;
  additions: number;
  deletions: number;
  patch: string | null;
}

// One pull request as tf keeps it on disk for dirsql (#2694).
export interface PullRequestRecord {
  number: number;
  // GraphQL's id, which marking a draft ready and turning on auto-merge take.
  nodeId: string;
  title: string;
  body: string;
  url: string;
  author: string;
  head: string;
  base: string;
  headSha: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  autoMerge: boolean;
  labels: string[];
  // As GitHub last computed it when the record was read; main moving on doesn't update a pull request (#3390).
  mergeable: 'mergeable' | 'conflicting' | 'unknown';
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  mergeCommit: string | null;
  fixes: number[];
  comments: PullRequestRecordComment[];
  // Only an open pull request's, so the issue view's Diff tab needs no read of its own (#3402); empty once it closes.
  files: PullRequestRecordFile[];
}
