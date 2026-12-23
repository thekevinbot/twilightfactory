// The pane's issue rows (#1158).

export interface IssueStatus {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed';
  stateReason?: string; // GitHub's: `completed`, `not_planned`, ...
  progress?: { done: number; total: number };
  subIssues?: IssueStatus[];
  // An open issue blocks it, so tf's issue machine leaves it waiting (#2165).
  blocked?: true;
  // The open issues that block it, which the pane nests it under (#2170).
  blockedBy?: number[];
  // Labeled icebox, so the pane leaves it out and the issue board shows it in its own column (#2689).
  iceboxed?: true;
}

// Each issue's open blockers, from gh's issue events (#2183): undefined where none has named them.
export type Blockers = (issue: number) => number[] | undefined;
