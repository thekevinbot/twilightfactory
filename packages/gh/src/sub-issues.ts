// An epic's sub-issue that changed, and the epic's counts after the change.
export interface SubIssueChange {
  parent: number;
  sub: number;
  subIssues: { total: number; open: number };
}
