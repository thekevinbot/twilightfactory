import type * as gh from 'twilight-gh';
import { storedHeadRun } from './actions-runs.js';
import { type FixTrainInput, TRAIN_WORKFLOW } from './fix-train.js';
import { tfCommented } from './pull-request-comments.js';
import { storedComments } from './pull-request-files.js';
import { isAncestor, MAIN, ridersOf, runOf } from './train-refs.js';

// Comments are read only for a lone member whose run failed and whose fix train main has passed, the one case they decide.
export const fixTrainInput = async (cwd: string, ref: string, pulls: number[], headSha: string, known?: gh.Run | null, conflicting = false, main = MAIN) => {
  const found = known === undefined ? await storedHeadRun(cwd, headSha, TRAIN_WORKFLOW) : known;
  const run = runOf(found);
  const current = await isAncestor(cwd, main, ref);
  const riders = await ridersOf(cwd, ref, main);
  const [only] = pulls;
  const answeredAt =
    found && run === 'failed' && !current && pulls.length === 1 && riders <= 1 && only !== undefined ? tfCommented(await storedComments(cwd, only)) : undefined;
  const answered = answeredAt !== undefined && found?.updatedAt !== undefined && Date.parse(answeredAt) > Date.parse(found.updatedAt);
  const input: FixTrainInput = { pulls, riders, current, conflicting, run, answered };
  return { input, run: found };
};
