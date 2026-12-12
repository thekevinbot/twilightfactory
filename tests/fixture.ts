import { appendFileSync } from 'node:fs';
import { inject } from 'vitest';

declare module 'vitest' {
  export interface ProvidedContext {
    fixtureTimes: string;
  }
}

// Every test builds its own fixtures. Each build's time goes to a file fixture-report.ts sums at the end of the run.
export const buildFixture = <T>(name: string, build: () => T): T => {
  const started = performance.now();
  const built = build();
  appendFileSync(inject('fixtureTimes'), `${JSON.stringify({ name: name.replace(/:.*/s, ''), ms: performance.now() - started })}\n`);
  return built;
};
