import { trainTickMs } from './main-tick-bound.js';

// The machines' runs in flight, so a stop waits for them before a paused loop's repo and GitHub change under it (#3669).
export const runsInFlight = (stopped: () => boolean, signedIn: () => Promise<{ token: string; repo: string }>) => {
  const inFlight = new Set<Promise<unknown>>();
  const track = (run: Promise<unknown>) => {
    inFlight.add(run);
    void run.finally(() => inFlight.delete(run)).catch(() => undefined);
    return run;
  };
  const tracked =
    <Result>(run: () => Promise<Result>) =>
    async () => {
      if (!stopped()) {
        await track(run());
      }
    };
  // The other machines leave a failed sign-in to main, so the status shows it once.
  const whenSignedIn = (run: (token: string, repo: string) => Promise<unknown>) =>
    tracked(async () => {
      const found = await signedIn().catch(() => undefined);
      if (found && !stopped()) {
        await run(found.token, found.repo);
      }
    });
  // Settles once the runs in flight have ended, or after a train tick's bound when one hangs.
  const settled = async () => {
    const bound = Promise.withResolvers<void>();
    const timer = setTimeout(bound.resolve, trainTickMs());
    await Promise.race([Promise.allSettled(inFlight), bound.promise]);
    clearTimeout(timer);
  };
  return { track, tracked, whenSignedIn, settled };
};
