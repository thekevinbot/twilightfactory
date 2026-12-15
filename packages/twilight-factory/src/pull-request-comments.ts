import { targetLastChange } from './implementors/agent.js';
import { commitDate, type PullRequestFacts } from './pull-request-facts.js';
import { storedComments } from './pull-request-files.js';
import type { Comment, OpenPullRequest, PullRequestTick } from './pull-request-tick.js';

// From the sync's copy, without bots': one that comments after each push would restart the agent after every delivery (#799).
export const knownComments = ({ cwd }: Pick<PullRequestTick, 'cwd'>, number: number): Promise<Comment[]> => storedComments(cwd, number);

export const latest = (times: string[]) => times.toSorted((a, b) => Date.parse(a) - Date.parse(b)).at(-1);

export const headPushed = (cwd: string, pr: OpenPullRequest, facts?: PullRequestFacts) => commitDate(cwd, pr.headSha, facts);

export const tfCommented = (all: Comment[]) => latest(all.filter(comment => targetLastChange([comment]) === undefined).map(({ createdAt }) => createdAt));

// tf last acted at its latest comment or push; the head commit's date stands for the push.
export const newComments = async (tick: Pick<PullRequestTick, 'cwd' | 'facts'>, pr: OpenPullRequest) => {
  const all = await knownComments(tick, pr.number);
  const others = targetLastChange(all);
  const tf = tfCommented(all);
  if (others === undefined || (tf !== undefined && Date.parse(tf) >= Date.parse(others))) {
    return false;
  }
  const pushedAt = await headPushed(tick.cwd, pr, tick.facts);
  return pushedAt === undefined || Date.parse(others) > Date.parse(pushedAt);
};
