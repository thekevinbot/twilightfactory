// An issue's agent and its pull request's share a worktree, and both machines can start theirs in one tick. Starts there
// run one at a time, and one finds the other's agent working first (#1499). Held only until the launch returns.
const starting = new Map<string, Promise<void>>();

export const oneStartAt = (dir: string, start: () => Promise<void>) => {
  const run = (starting.get(dir) ?? Promise.resolve()).then(start);
  const settled = run.catch(() => undefined);
  starting.set(dir, settled);
  void settled.then(() => {
    if (starting.get(dir) === settled) {
      starting.delete(dir);
    }
  });
  return run;
};
