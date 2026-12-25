// An open epic's counts of sub-issues, after one of them or the epic itself changed.
export interface SubIssueChange {
  parent: number;
  subIssues: { total: number; open: number };
}
