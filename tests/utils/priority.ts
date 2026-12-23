import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';

// Claude Code takes seconds of CPU to boot, in a hook that may be slow. At a normal priority it took them from the spec
// running beside it in the other worker, whose test has one second.
export const LOW_PRIORITY = 'nice -n 19';

const entries = (dir: string) => readdir(dir).catch(() => [] as string[]);

// Every thread of the processes started with XDG_RUNTIME_DIR=`runtime`: Claude Code, its mod's tf and what they run.
const threadsOf = async (runtime: string) => {
  const pids = (await entries('/proc')).filter(name => /^\d+$/.test(name));
  const threads = await Promise.all(
    pids.map(async pid => {
      const env = await readFile(`/proc/${pid}/environ`, 'utf8').catch(
        () => '',
      );
      return env.split('\0').includes(`XDG_RUNTIME_DIR=${runtime}`)
        ? entries(`/proc/${pid}/task`)
        : [];
    }),
  );
  return threads.flat().map(Number);
};

const raise = (thread: number) => {
  try {
    if (os.getPriority(thread) === 0) {
      return false;
    }
    os.setPriority(thread, 0);
    return true;
  } catch (error) {
    // It ended since it was listed.
    if ((error as { info?: { code?: string } }).info?.code === 'ESRCH') {
      return false;
    }
    throw error;
  }
};

// Brings a Claude Code started at LOW_PRIORITY back to normal. A thread started meanwhile takes its parent's priority,
// so it looks again until none is low.
export const normalPriority = async (runtime: string): Promise<void> => {
  const raised = (await threadsOf(runtime)).map(raise);
  if (raised.includes(true)) {
    await normalPriority(runtime);
  }
};
