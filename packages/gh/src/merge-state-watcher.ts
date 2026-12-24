// One open pull request's merge state, as GitHub's GraphQL names it.
export interface MergeState {
  number: number;
  // The head commit GitHub computed the state for, so a state read before a push isn't taken for the new head (#3572).
  head: string | null;
  mergeable: string;
  mergeStateStatus: string | null;
}

export interface MergeStates {
  pullRequests: MergeState[];
}
