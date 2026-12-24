export interface Issue {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  labels: string[];
  author: string;
  url: string;
  // How many open issues GitHub has blocking it.
  blockedBy: number;
  // Which open issues block it. A poll reads them; a webhook leaves them out unless none do (#2183).
  blockers?: number[];
  // Why it closed, or that it reopened, when GitHub says.
  stateReason?: string;
}

export interface LabeledIssue extends Issue {
  label: string;
}

// On an issue or a pull request: GitHub treats both as issues.
export interface IssueComment {
  issue: number;
  id: number;
  body: string;
  author: string;
  url: string;
  createdAt: string;
  // A GitHub App or other bot account wrote it.
  bot?: boolean;
}
