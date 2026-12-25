import { openIssue } from './claude.ts';
import { seedStore } from './store.ts';

// Writes a thousand open issues to the store over and over until stopped, as the sync does in a burst, so a loop there is
// always reading some of them.
export const busyStore = (cwd: string) => {
  let round = 0;
  const write = () => {
    round += 1;
    const issues = Array.from({ length: 1000 }, (_, index) =>
      openIssue(index + 1, `Title ${round}`),
    );
    seedStore(cwd, Object.assign({}, ...issues));
  };
  write();
  const writes = setInterval(write, 20);
  return () => clearInterval(writes);
};
