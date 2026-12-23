export interface SyncOptions {
  // The checkout's `.twilightfactory/`.
  dir: string;
  repo: string;
  token: string;
  base?: string;
  intervalMs?: number;
  slowMs?: number;
  // How far back an empty store reads closed issues and pull requests.
  historyDays?: number;
  // The gh CLI, for Event Streams. Without it the sync only polls.
  gh?: string;
  // Where writers ask for a read now.
  socket?: string;
  onError?: (family: string, error: unknown) => void;
}
