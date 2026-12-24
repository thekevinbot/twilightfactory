export interface SyncOptions {
  // The checkout's `.twilightfactory/`.
  dir: string;
  repo: string;
  token: string;
  base?: string;
  intervalMs?: number;
  slowMs?: number;
  // How long GitHub gets for one answer.
  stallMs?: number;
  // How far back the first read of an empty store takes closed issues and pull requests; the history reads the rest.
  historyDays?: number;
  // The gh CLI, for Event Streams. Without it the sync only polls.
  gh?: string;
  // Where writers ask for a read now.
  socket?: string;
  // Once the first read of GitHub is in the files.
  onFirstRead?: () => void;
  onError?: (family: string, error: unknown) => void;
}
