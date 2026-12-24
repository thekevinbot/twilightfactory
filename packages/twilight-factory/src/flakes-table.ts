import type { Flakes } from './flakes.js';

// Apart from the reads, so `tf throughput` loads neither the database nor the GitHub client to print it (#3660).
export const flakesTable = ({ tests }: Flakes) => {
  if (tests.length === 0) {
    return '';
  }
  const rows = [['flaky test', 'failures'], ...tests.map(({ test, failures }) => [test, String(failures)])];
  const width = Math.max(...rows.map(([test = '']) => test.length));
  return rows.map(([test = '', failures = '']) => `${test.padEnd(width)}  ${failures}`).join('\n');
};
