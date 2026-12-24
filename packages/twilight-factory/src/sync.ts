import path from 'node:path';
import { startSync } from 'twilight-gh';
import { githubRepo, gitToplevel } from './github-repo.js';
import { syncAnswers } from './active-session.js';
import { ALREADY_RUNS, syncSocket } from './loop-socket.js';
import { githubToken } from './token.js';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// GitHub's one reader: it keeps `.twilightfactory/` current, and tf reads only that.
export const sync = async (cwd: string) => {
  const repo = await githubRepo(cwd);
  // A second one would read GitHub beside the first and take its socket.
  if (await syncAnswers(repo)) {
    process.stderr.write(`tf: a sync for ${repo} already runs; this one exits\n`);
    process.exitCode = ALREADY_RUNS;
    return;
  }
  const token = await githubToken(() => undefined);
  const dir = path.join(await gitToplevel(cwd), '.twilightfactory');
  const running = startSync({
    dir,
    repo,
    token,
    gh: 'gh',
    socket: syncSocket(repo),
    onError: (family, error) => process.stderr.write(`tf sync: ${family}: ${message(error)}\n`),
  });
  const stop = () => {
    running.stop();
    process.exitCode = 0;
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
};
