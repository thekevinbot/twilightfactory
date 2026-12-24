// `key` must come from the resource itself (id plus updated_at, say), so webhook and poll agree on it.
export interface Change<T = unknown> {
  key: string;
  data: T;
}

// A change and the event type it fires.
export interface Found<T = unknown> extends Change<T> {
  type: string;
}

export interface GitHubEvent<T = unknown> extends Found<T> {
  via: 'webhook' | 'poll';
}

export type Handler<T = unknown> = (event: GitHubEvent<T>) => unknown;
