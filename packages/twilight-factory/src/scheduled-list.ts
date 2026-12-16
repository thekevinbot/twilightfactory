import { latestFire, nextFire } from 'twilight-scheduled-machine';
import { database } from './dirsql.js';

// One row of the robot button's list.
export interface ListedScheduledAgent {
  name: string;
  cron: string;
  // The cron's next fire, as the robot button lists it, and the one before it for the clock (#2952); undefined for a cron that doesn't parse.
  next?: string;
  last?: string;
  // An inactive agent's cron starts nothing, so the list shows it as off (#2347).
  active: boolean;
}

const fire = (find: (cron: string, now: number) => string, cron: string, now: number) => {
  try {
    return find(cron, now) || undefined;
  } catch {
    // A cron that doesn't parse has no fire to show.
  }
};

export const listScheduledAgents = async (root: string, now = Date.now()): Promise<ListedScheduledAgent[]> => {
  const rows = await database(root).query('SELECT name, cron, active FROM scheduled WHERE disabled = 0 ORDER BY name');
  return rows.map(({ name, cron, active }) => {
    const [next, last] = cron ? [fire(nextFire, String(cron), now), fire(latestFire, String(cron), now)] : [];
    return { name: String(name), cron: String(cron), next, last, active: active !== 0 };
  });
};
