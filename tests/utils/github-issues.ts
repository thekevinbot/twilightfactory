type Stub = (
  priority: number,
  method: string,
  urlPathPattern: string,
  jsonBody: unknown,
  status?: number,
) => { response: object };

export interface Issue {
  number: number;
  title: string;
}

// The id GitHub gives issue `number`, which is not its number.
export const issueIdOf = (number: number) => number + 5000;

// The number and id of every issue tf files.
export const FILED = 900;

// GitHub's answers about issues: the open ones, any one by its number, and tf's writes to them.
export const issueAnswers = (stub: Stub, repo: string, issues: Issue[]) => {
  const base = `/repos/${repo}/issues`;
  const one = stub(1, 'GET', `${base}/[0-9]+`, undefined);
  return [
    stub(
      1,
      'GET',
      base,
      issues.map(({ number, title }) => ({
        number,
        title,
        state: 'open',
        body: null,
        user: { login: 'thekevinbot' },
        labels: [],
        html_url: `https://github.com/${repo}/issues/${number}`,
        created_at: '2026-12-14T00:00:00Z',
        updated_at: '2026-12-14T00:00:00Z',
        closed_at: null,
      })),
    ),
    {
      ...one,
      response: {
        ...one.response,
        transformers: ['response-template'],
        body: `{"number":{{request.pathSegments.[4]}},"id":{{math request.pathSegments.[4] '+' ${issueIdOf(0)}}} }`,
      },
    },
    stub(
      1,
      'POST',
      // An issue tf files, a comment it posts, or a link to what blocks one.
      `${base}(/[0-9]+/(comments|dependencies/blocked_by))?`,
      {
        number: FILED,
        id: FILED,
        html_url: `https://github.com/${repo}/issues/${FILED}`,
      },
      201,
    ),
    stub(1, 'POST', `${base}/[0-9]+/labels`, []),
    stub(1, 'DELETE', `${base}/[0-9]+/labels/[^/]+`, []),
    stub(1, 'PATCH', `${base}/[0-9]+`, {}),
  ];
};
