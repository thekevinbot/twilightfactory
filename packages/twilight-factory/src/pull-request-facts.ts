import { git } from './train-refs.js';
import { serially } from './worktrees.js';

// Open pull requests' commit dates by sha, each read once (#1402). In memory only: a restart reads them again.
export interface PullRequestFacts {
  dates: Map<string, string | undefined>;
}

export const pullRequestFacts = (): PullRequestFacts => ({ dates: new Map() });

const dated = (cwd: string, ref: string) => git(cwd, 'show', '-s', '--format=%cI', ref).then(date => date || undefined);

// From git, not GitHub: a head not yet fetched is fetched once. A failed fetch throws, so the next tick tries again: no
// date would make every comment look new.
const headDate = async (cwd: string, sha: string) =>
  (await dated(cwd, sha).catch(() => undefined)) ??
  (await serially(() => git(cwd, 'fetch', '-q', '--no-write-fetch-head', 'origin', sha)).then(() => dated(cwd, sha)));

export const commitDate = async (cwd: string, sha: string, facts?: PullRequestFacts) => {
  if (facts?.dates.has(sha)) {
    return facts.dates.get(sha);
  }
  const date = await headDate(cwd, sha);
  facts?.dates.set(sha, date);
  return date;
};

// Origin's base as the loop's last fetch left it, read each time since no event keeps it up.
export const baseDate = (cwd: string, base: string) => dated(cwd, `refs/remotes/origin/${base}`).catch(() => undefined);

// Drops what no open pull request's head needs.
export const keepHeads = (facts: PullRequestFacts, heads: string[]) => {
  const kept = new Set(heads);
  for (const sha of facts.dates.keys()) {
    if (!kept.has(sha)) {
      facts.dates.delete(sha);
    }
  }
};
