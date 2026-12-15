import { type BlockFields, blockedSince, blockFields } from '../blocked.js';
import type { Api } from './api.js';
import type { OpenPullNode } from './shapes.js';

const field = (number: number) => `b${number}: pullRequest(number: ${number}) { ${blockFields(number)} }`;

// Only a blocked pull request with auto-merge on can be stuck, so only those cost a read of their checks (#1274).
export const blockedTimes = async (github: Api, owner: string, name: string, open: OpenPullNode[]) => {
  const times = new Map<number, string>();
  const blocked = open.filter(node => node.mergeStateStatus === 'BLOCKED' && !node.isDraft && node.autoMergeRequest?.enabledAt);
  if (blocked.length === 0) {
    return times;
  }
  const fields = blocked.map(({ number }) => field(number)).join(' ');
  const { repository } = await github.graphql<{ repository: Record<string, BlockFields | null> }>(
    `query Blocked($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
    { owner, name },
  );
  for (const { number } of blocked) {
    const node = repository[`b${number}`];
    const since = node ? blockedSince(node) : undefined;
    if (since) {
      times.set(number, since);
    }
  }
  return times;
};
