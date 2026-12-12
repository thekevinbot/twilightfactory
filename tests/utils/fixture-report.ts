import type { Reporter, TestModule } from 'vitest/node';

const sum = (ms: number[]) => ms.reduce((a, b) => a + b, 0);

// Prints the time spent building each fixture, summed over the run.
export default class FixtureReport implements Reporter {
  private readonly totals: Record<string, number[]> = {};

  onTestModuleEnd(module: TestModule) {
    const { fixtureMs = {} } = module.meta();
    for (const [name, ms] of Object.entries(fixtureMs)) {
      this.totals[name] = [...(this.totals[name] ?? []), ...ms];
    }
  }

  onTestRunEnd() {
    const rows = Object.entries(this.totals).sort(([, a], [, b]) => sum(b) - sum(a));
    const all = rows.flatMap(([, ms]) => ms);
    // biome-ignore lint/suspicious/noConsole: the run's log is where the fixture times are read.
    console.log(
      [
        `Fixture builds: ${all.length}, ${(sum(all) / 1000).toFixed(1)}s in all`,
        ...rows.map(([name, ms]) => `  ${(sum(ms) / 1000).toFixed(2).padStart(7)}s  ${String(ms.length).padStart(4)}×  ${name}`),
      ].join('\n'),
    );
  }
}
