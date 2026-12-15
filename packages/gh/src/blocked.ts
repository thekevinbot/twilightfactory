export interface CheckContext {
  __typename?: string;
  conclusion?: string | null;
  completedAt?: string | null;
  state?: string;
  createdAt?: string;
  isRequired?: boolean;
}

export interface BlockFields {
  isDraft?: boolean;
  mergeStateStatus?: string;
  autoMergeRequest?: { enabledAt?: string | null } | null;
  commits?: { nodes: { commit: { committedDate?: string; statusCheckRollup?: { contexts: { nodes: CheckContext[] } } | null } }[] };
}

const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const passed = ({ __typename, conclusion, state }: CheckContext) => PASSED.has((__typename === 'StatusContext' ? state : conclusion) ?? '');
const checkedAt = ({ __typename, completedAt, createdAt }: CheckContext) => (__typename === 'StatusContext' ? createdAt : completedAt) ?? undefined;

export const blockedSince = ({ isDraft, mergeStateStatus, autoMergeRequest, commits }: BlockFields) => {
  const enabledAt = autoMergeRequest?.enabledAt;
  if (isDraft || mergeStateStatus !== 'BLOCKED' || !enabledAt) {
    return;
  }
  const head = commits?.nodes[0]?.commit;
  const checks = head?.statusCheckRollup?.contexts.nodes ?? [];
  // GitHub doesn't flag a check a ruleset requires; then every check stands in for the gate (#1707).
  const flagged = checks.filter(({ isRequired }) => isRequired);
  const required = flagged.length > 0 ? flagged : checks;
  if (required.length === 0 || !required.every(passed)) {
    return;
  }
  const times = [enabledAt, head?.committedDate, ...required.map(checkedAt)].filter((at): at is string => typeof at === 'string');
  return times.toSorted((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
};

export const blockFields = (number: number) =>
  `isDraft mergeStateStatus autoMergeRequest { enabledAt } commits(last: 1) { nodes { commit { committedDate statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { conclusion completedAt isRequired(pullRequestNumber: ${number}) } ... on StatusContext { state createdAt isRequired(pullRequestNumber: ${number}) } } } } } } }`;
