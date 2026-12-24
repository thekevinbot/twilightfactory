import { machineRunning, onRan } from './machine-runs.js';

// Under `tf run --ticks`, a line each time the loop goes quiet: no request or socket read is under way and no
// machine runs. It counts the state reads answered so far, so a spec waits on the quiet after its own read rather than
// for a set time (#3681).
export const settles = (print: (stateReads: number) => void, github: Promise<typeof import('twilight-gh')>) => {
  let serving = 0;
  let stateReads = 0;
  let endedSincePrint = false;
  let checking = false;
  // GitHub's client comes with the machines, after the socket listens, so `--ticks` doesn't hold the socket back.
  let reading = () => false;
  const check = () => {
    endedSincePrint = true;
    if (checking) {
      return;
    }
    checking = true;
    // After the microtasks an end sets off, so work it starts counts as busy.
    setImmediate(() => {
      checking = false;
      if (endedSincePrint && serving === 0 && !machineRunning() && !reading()) {
        endedSincePrint = false;
        print(stateReads);
      }
    });
  };
  void github.then(gh => {
    reading = gh.readingGitHub;
    gh.onReadEnd(check);
  });
  onRan(check);
  return (pathname: string) => {
    // Held until something changes, so it is no work under way.
    if (pathname.endsWith('/changed')) {
      return () => undefined;
    }
    serving += 1;
    return () => {
      serving -= 1;
      if (pathname === '/state') {
        stateReads += 1;
      }
      check();
    };
  };
};
