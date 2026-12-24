export interface PullRequestHead {
  number: number;
  headSha: string;
  committedAt: string | undefined;
  base: string;
  baseSha: string;
  baseCommittedAt: string | undefined;
}
