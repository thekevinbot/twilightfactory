import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// The sync's copy of GitHub in a checkout, .twilightfactory/, written as the sync writes it. Each key is a path under
// that folder; `synced` marks the first full read done, which tf waits for. The files are written in order with nothing
// between them, as a loop may already be reading.
export const seedStore = (
  cwd: string,
  files: Record<string, unknown>,
  synced = true,
) => {
  const dir = path.join(cwd, '.twilightfactory');
  const last =
    synced && !('sync.json' in files)
      ? { 'sync.json': { syncedAt: '2026-12-14T00:00:00Z' } }
      : {};
  const all = Object.entries({ ...files, ...last });
  for (const [file, content] of all) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(
      path.join(dir, file),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
};

// What a store holds, or how to make it from the commit main is on.
export type Files =
  | Record<string, unknown>
  | ((head: string) => Record<string, unknown>);
export const filesAt = (files: Files, head: string) =>
  typeof files === 'function' ? files(head) : files;

// One tests.yml run on main, as the sync writes runs/<id>.json.
export const mainRun = (
  id: number,
  sha: string,
  fields: Record<string, unknown> = {},
) => ({
  id,
  workflow: 'tests.yml',
  name: 'Tests',
  title: 'Tests (plain)',
  event: 'workflow_dispatch',
  branch: 'main',
  sha,
  status: 'completed',
  conclusion: 'success',
  attempt: 1,
  pullRequests: [],
  createdAt: '2026-12-14T00:00:00Z',
  startedAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:05:00Z',
  url: `https://github.com/acme/widgets/actions/runs/${id}`,
  ...fields,
});

// One issue, as the sync writes issues/<number>.json.
export const storedIssue = (
  repo: string,
  number: number,
  fields: Record<string, unknown> = {},
) => ({
  number,
  title: `Issue ${number}`,
  body: '',
  state: 'open',
  labels: [],
  author: 'octocat',
  url: `https://github.com/${repo}/issues/${number}`,
  createdAt: '2026-12-14T00:00:00Z',
  ...fields,
});
