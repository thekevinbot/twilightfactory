import { mainStore } from './main-store.js';
import { releaseTag, warrantsRelease } from './release.js';
import { latestReleaseTag, sinceRelease } from './release-files.js';
import { trainsOn } from './state.js';

export type ReleaseOffer = { due: false } | { due: true; sha: string; tag: string; since: string };

const NOT_DUE: ReleaseOffer = { due: false };

const offer = (sha: string, since: string): ReleaseOffer => ({ due: true, sha, tag: releaseTag(sha), since });

// The release due at main's head, from the sync's copy of GitHub alone (#3397). Under trains only a passing train moves
// main, so its head needs no run of its own (#1924).
export const releaseOffer = async (cwd: string): Promise<ReleaseOffer> => {
  const main = mainStore(cwd);
  const [sha, latest, trains] = await Promise.all([main.read('main.head'), latestReleaseTag(cwd), trainsOn(cwd)]);
  if (!sha || latest === undefined) {
    return NOT_DUE;
  }
  if (!trains && (await main.read('main.completed_run'))?.conclusion !== 'success') {
    return NOT_DUE;
  }
  if (latest === null) {
    return offer(sha, 'first release');
  }
  const since = await sinceRelease(cwd, latest, sha);
  return since && warrantsRelease(since.files) ? offer(sha, `${since.commits} commits since ${latest}`) : NOT_DUE;
};
