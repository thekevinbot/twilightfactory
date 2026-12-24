export interface OpenPull {
  number: number;
  nodeId: string;
  draft: boolean;
  head: string;
  base: string;
  headSha: string;
  url: string;
  autoMerge: boolean;
  labels: string[];
}
