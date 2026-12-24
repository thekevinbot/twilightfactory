import { commitGit } from './commit-git.js';
import { lines } from './train-refs.js';

// How big an open pull request is, for its card on the trains tab (#3381): from git over the head the train tick
// fetched, so no GitHub read per pull request. `from` is its base's commit. A head git doesn't hold yet gives none.

export interface SystemPullFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface SystemPullSize {
  additions: number;
  deletions: number;
  commits: number;
  files: SystemPullFile[];
}

// A binary file's counts are `-`.
const count = (text: string | undefined) => Number.parseInt(text ?? '', 10) || 0;

export const pullSize = async (cwd: string, from: string, headSha: string): Promise<SystemPullSize | undefined> => {
  try {
    const [numstat, commits] = await Promise.all([
      commitGit(cwd, 'diff', '--numstat', '--no-renames', `${from}...${headSha}`),
      commitGit(cwd, 'rev-list', '--count', `${from}..${headSha}`),
    ]);
    const files = lines(numstat).map(line => {
      const [additions, deletions, ...name] = line.split('\t');
      return { path: name.join('\t'), additions: count(additions), deletions: count(deletions) };
    });
    return {
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      commits: count(commits),
      files,
    };
  } catch {
    return undefined;
  }
};
