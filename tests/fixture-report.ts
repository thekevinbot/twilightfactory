import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

// A global setup, not a reporter: CI passes --reporter, which replaces the config's reporters.
export const setup = (project: TestProject) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tf-fixture-times-'));
  const file = path.join(dir, 'times.jsonl');
  writeFileSync(file, '');
  project.provide('fixtureTimes', file);
  return () => {
    const totals = new Map<string, { builds: number; ms: number }>();
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line !== '') {
        const { name, ms } = JSON.parse(line) as { name: string; ms: number };
        const total = totals.get(name) ?? { builds: 0, ms: 0 };
        totals.set(name, { builds: total.builds + 1, ms: total.ms + ms });
      }
    }
    rmSync(dir, { recursive: true, force: true });
    const rows = [...totals].sort(([, a], [, b]) => b.ms - a.ms);
    const allMs = rows.reduce((all, [, total]) => all + total.ms, 0);
    const allBuilds = rows.reduce((all, [, total]) => all + total.builds, 0);
    // biome-ignore lint/suspicious/noConsole: the run's log is where the fixture times are read.
    console.log(
      [
        `Fixture builds: ${allBuilds}, ${(allMs / 1000).toFixed(1)}s in all`,
        ...rows.map(([name, { builds, ms }]) => `  ${(ms / 1000).toFixed(2).padStart(7)}s  ${String(builds).padStart(4)}×  ${name}`),
      ].join('\n'),
    );
  };
};
