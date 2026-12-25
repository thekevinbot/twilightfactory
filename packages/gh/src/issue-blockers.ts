import type { Events } from './gh-events.js';

export interface IssueBlockers {
  // The open issues that block it, or undefined while no event has named them.
  of: (issue: number) => number[] | undefined;
}

// Each open issue's open blockers, as the issue events name them (#2183). Subscribe before the first poll, which names them
// for every open issue.
export const issueBlockers = (events: Events): IssueBlockers => {
  const known = new Map<number, number[]>();
  events.on('issues', ({ type, data }) => {
    if (type === 'issues.closed') {
      known.delete(data.number);
    } else if (data.blockers !== undefined) {
      known.set(data.number, data.blockers);
    }
  });
  return { of: issue => known.get(issue) };
};
