import { stripVTControlCharacters } from 'node:util';

export const STEP_FAILED = new Set(['failure', 'timed_out', 'cancelled']);

// A test step is one named for tests that the failure skipped; tf's tests.yml runs `just test` after setup.
export const skippedTests = (steps: { name: string; conclusion: string | null }[], failedAt: number) =>
  steps.slice(failedAt + 1).some(step => step.conclusion === 'skipped' && /\btest\b/i.test(step.name));

const TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z /;
const ERROR_LINE = /^(?:##\[error\]|\w*Error:|error:|fatal:)/i;
const EXIT_CODE = '##[error]Process completed with exit code';

// The first error-looking line in the failed step's section, before GitHub's generic exit-code line.
export const errorLine = (log: string, step: string): string | undefined => {
  const lines = log.split('\n').map(line => stripVTControlCharacters(line.replace(TIMESTAMP, '')).trim());
  const start = Math.max(0, lines.indexOf(`##[group]${step}`));
  const section = lines.slice(start);
  return (
    section.find(line => ERROR_LINE.test(line) && !line.startsWith(EXIT_CODE)) ?? section.find(line => line.startsWith(EXIT_CODE))?.replace('##[error]', '')
  );
};

const FAIL = /^FAIL\s+(?<name>\S+ > .+)$/;
const MAX_FAILING_TESTS = 10;

const FLAKY = /^FLAKY\s+(?<name>\S+ > .+)$/;

const endsMessage = (line: string) => FAIL.test(line) || FLAKY.test(line) || line.startsWith('⎯') || line.startsWith('##[');

// The lines after a `FAIL` line: its whole error, up to its `❯ file:line` location. A pane spec's error holds the
// captured screen, whose last rows often show the cause, so none is cut (#3356).
const failureMessage = (after: string[]): string[] => {
  const end = after.findIndex(endsMessage);
  const section = end < 0 ? after : after.slice(0, end);
  const location = section.find(line => line.startsWith('❯'));
  const before = location ? section.slice(0, section.indexOf(location)) : section;
  const message = before.filter(Boolean);
  return location ? [...message, location] : message;
};

export interface FailingTest {
  test: string;
  message: string;
}

// Vitest's summary names each failing test as `FAIL file > name`, then its error. A test that failed and then passed
// on a retry is named the same way with `FLAKY`, by the repository's reporter (#3541).
const named = (log: string, marker: RegExp): FailingTest[] => {
  const lines = log.split('\n').map(line => stripVTControlCharacters(line.replace(TIMESTAMP, '')).trim());
  const found = new Map<string, string[]>();
  for (const [index, line] of lines.entries()) {
    const name = marker.exec(line)?.groups?.name;
    if (name && !found.has(name) && found.size < MAX_FAILING_TESTS) {
      found.set(name, failureMessage(lines.slice(index + 1)));
    }
  }
  return Array.from(found, ([test, message]) => ({ test, message: message.join('\n') }));
};

export const failures = (log: string) => named(log, FAIL);
export const flakyTests = (log: string) => named(log, FLAKY);

// A failing test as `tf test` prints it: its name, then its message indented.
export const failureText = ({ test, message }: FailingTest): string =>
  [
    test,
    ...message
      .split('\n')
      .filter(Boolean)
      .map(text => `  ${text}`),
  ].join('\n');

export interface RunJob {
  id: number;
  name: string;
  status: string;
  conclusion: string;
  startedAt: string;
  completedAt: string;
  // A running train's job: the step it is in. A failed job's: the step it failed in, the line that says why its tests never ran, or its failing tests.
  step?: string;
  error?: string | undefined;
  failures?: FailingTest[];
  // Its annotations, which tell a test failure from a timeout, a cancel or a lost runner.
  annotations?: string[];
  // Tests that failed and then passed on a retry, when its log was read (#3541).
  flaky?: FailingTest[];
}
