export interface Running {
  done: number;
  total: number;
  failed: string[];
}

type Stub = (
  priority: number,
  method: string,
  urlPathPattern: string,
  jsonBody: unknown,
) => object;

const MINUTE_MS = 60_000;

// GitHub's answers about main's test runs: one passed in 5 minutes, and with `running` another began a minute ago.
export const runReads = (
  stub: Stub,
  repo: string,
  sha: string,
  running: Running | undefined,
) => {
  const base = `/repos/${repo}`;
  const passed = {
    id: 1,
    name: 'Tests',
    display_title: 'Tests',
    path: '.github/workflows/tests.yml',
    head_branch: 'main',
    head_sha: sha,
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-12-14T00:00:00Z',
    updated_at: '2026-12-14T00:05:00Z',
    run_started_at: '2026-12-14T00:00:00Z',
    html_url: `https://github.com/${repo}/actions/runs/1`,
  };
  const runs = `${base}/actions(/workflows/[^/]+)?/runs`;
  if (!running) {
    return [stub(1, 'GET', runs, { total_count: 1, workflow_runs: [passed] })];
  }
  const began = new Date(Date.now() - MINUTE_MS).toISOString();
  const live = {
    ...passed,
    id: 2,
    status: 'in_progress',
    conclusion: null,
    created_at: began,
    updated_at: began,
    run_started_at: began,
    html_url: `https://github.com/${repo}/actions/runs/2`,
  };
  // Two shards that each did half, the first failure in one and the rest in the other.
  const [done, total] = [running.done / 2, running.total / 2];
  const shards = [
    { done, total, failed: running.failed.slice(0, 1) },
    { done, total, failed: running.failed.slice(1) },
  ];
  return [
    stub(1, 'GET', runs, { total_count: 2, workflow_runs: [live, passed] }),
    stub(1, 'GET', `${base}/commits/${sha}/check-runs`, {
      total_count: shards.length,
      check_runs: shards.map((shard, index) => ({
        id: 11 + index,
        name: `tests progress (${index + 1}/${shards.length})`,
        head_sha: sha,
        status: 'in_progress',
        conclusion: null,
        output: {
          title: `${shard.done}/${shard.total}`,
          summary: shard.failed.join('\n'),
        },
      })),
    }),
  ];
};
