export interface Released {
  tag: string;
  commits: number;
  files: string[];
}

type Stub = (
  priority: number,
  method: string,
  urlPathPattern: string,
  jsonBody: unknown,
) => object;

// GitHub's answers about the newest release, and what main has gained since it.
export const releaseReads = (
  stub: Stub,
  repo: string,
  sha: string,
  released: Released | undefined,
) =>
  released
    ? [
        stub(1, 'GET', `/repos/${repo}/releases`, [
          {
            id: 1,
            tag_name: released.tag,
            name: released.tag,
            target_commitish: 'main',
            html_url: `https://github.com/${repo}/releases/1`,
            draft: false,
            prerelease: false,
            created_at: '2026-11-01T00:00:00Z',
            published_at: '2026-11-01T00:00:00Z',
          },
        ]),
        stub(
          1,
          'GET',
          `/repos/${repo}/compare/${released.tag}\\.\\.\\.${sha}`,
          {
            ahead_by: released.commits,
            files: released.files.map(filename => ({ filename })),
          },
        ),
      ]
    : [];
