import type { Api } from './api.js';
import * as shape from './shapes.js';
import type { Store } from './store.js';

interface Status {
  id: number | null;
  context: string;
  createdAt: string;
}

// The reads keyed by commit or read on the slow clock, each writing its own file.
export const families = (github: Api, files: Store, at: string) => ({
  statuses: async (sha: string) => {
    const listed = await github.pages<shape.ListedStatus>(`${at}/commits/${sha}/statuses?per_page=100`);
    const file = `statuses/${sha}.json`;
    const known = (await files.read<{ statuses: Status[] }>(file))?.statuses ?? [];
    const key = (status: Status & { state?: string }) => (status.id === null ? `${status.context}|${status.state}|${status.createdAt}` : `${status.id}`);
    const merged = new Map(known.map(status => [key(status), status]));
    for (const status of listed.data) {
      const mapped = shape.statusOf(status);
      merged.set(key(mapped), mapped);
    }
    await files.write(file, { sha, statuses: [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  },

  checkRuns: async (sha: string) => {
    const listed = await github.get<{ check_runs: shape.ListedCheckRun[] }>(`${at}/commits/${sha}/check-runs?per_page=100`);
    if (listed.changed) {
      await files.write(`check-runs/${sha}.json`, { sha, checkRuns: listed.data.check_runs.map(shape.checkRunOf) });
    }
  },

  releases: async () => {
    const listed = await github.get<shape.ListedRelease[]>(`${at}/releases?per_page=100`);
    if (listed.changed) {
      await files.write('releases/releases.json', listed.data.map(shape.releaseOf));
    }
  },

  rulesets: async () => {
    const listed = await github.get<{ id: number }[]>(`${at}/rulesets?includes_parents=false`);
    const details = await Promise.all(listed.data.map(({ id }) => github.get<unknown>(`${at}/rulesets/${id}`)));
    if (listed.changed || details.some(detail => detail.changed)) {
      await files.write(
        'rulesets.json',
        details.map(detail => detail.data),
      );
    }
  },
});
