export interface TestResult {
  conclusion: string;
  url: string;
  failures: string[];
}

// Apart from the run itself, so the command loads no GitHub client.
export const testReport = ({ conclusion, url, failures }: TestResult) =>
  [`tf test: ${conclusion === 'success' ? 'passed' : conclusion || 'failed'}: ${url}`, ...failures].join('\n');
