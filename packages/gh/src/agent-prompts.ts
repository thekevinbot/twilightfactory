export interface ThreadComment {
  body: string;
  createdAt: string;
}

export interface IssueThread {
  title: string;
  body: string;
  comments: ThreadComment[];
  // Labeled red: the fixer's issue, with main's failures (#1630, #1643).
  red: boolean;
  // Its pull requests closed without merging, each with its comments (#1115).
  rejected: { url: string; comments: ThreadComment[] }[];
}
