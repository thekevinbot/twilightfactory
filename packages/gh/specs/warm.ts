import { github, issueNode, listed, run } from './github.ts';

const ROUNDS = 5;
const AT_ONCE = 8;

const round = async () => {
  const gh = await github();
  await gh.rest('GET', '/issues\\?.*', { body: [listed(3)] });
  await gh.rest('GET', '/actions/runs\\?.*', { body: { total_count: 1, workflow_runs: [run(9, { conclusion: 'failure' })] } });
  await gh.item(3, issueNode(3));
  const sync = gh.start();
  await sync.cycle();
  await sync.cycle();
  await gh.requests();
  await gh.stop();
};

// WireMock's first answers after it starts take a few hundred milliseconds, more than a spec has.
export const setup = async () => {
  for (let done = 0; done < ROUNDS; done += 1) {
    await Promise.all(Array.from({ length: AT_ONCE }, round));
  }
};
