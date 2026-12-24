/**
 * Every `tf` command answers in under 0.1 s, the ones that read or write GitHub included (#3660). Kevin: "Most functions
 * in tf, including those that depend on external endpoints, should resolve in under .1s." tf answers from its copy of
 * GitHub, and GitHub answers at once here, so the time is tf's own. Agents and the mod run these all day (#3659).
 */
import { describe, expect, test } from 'vitest';
import { medianOf, timed } from '../../utils/budget.ts';
import { runTf } from '../../utils/command.ts';
import { tfStatus } from '../../utils/loop.ts';
import { mainRun, storedIssue } from '../../utils/store.ts';
import { sharedLoop } from '../../utils/warm-loop.ts';

const BUDGET_MS = 100;

const repo = 'acme/widgets';

// Main passed its tests and never released, so a release is due at its head, and issue #91 is open.
const tf = sharedLoop(repo, async ({ cwd, sha, env, seed }) => {
  await seed({
    'runs/1.json': mainRun(1, sha),
    [`statuses/${sha}.json`]: { sha, statuses: [] },
    'releases/releases.json': [],
    'issues/91.json': storedIssue(repo, 91),
  });
  await tfStatus(cwd, env, 15_000);
});

const median = (args: string[]) => {
  const { cwd, env } = tf();
  return medianOf(() =>
    timed(async () => {
      const { code, stderr } = await runTf(cwd, env, ...args);
      if (code !== 0) {
        throw new Error(`tf ${args.join(' ')} exited ${code}: ${stderr}`);
      }
    }),
  );
};

/** The commands that only read. */
describe('A tf command that reads', () => {
  /** Each on its own, so a slow one names itself. */
  test.each([
    ['--version'],
    ['--help'],
    ['context'],
    ['state --json'],
    ['pane --json'],
    ['status'],
    ['issue 91 --json'],
    ['issue list --json'],
    ['settings --json'],
    ['agents --json'],
    ['active --json'],
    ['prompt issue 91'],
    ['throughput --json'],
  ])('tf %s', async command => {
    expect(await median(command.split(' '))).toBeLessThan(BUDGET_MS);
  });
});

/** The commands that change tf's settings, its loop or GitHub. */
describe('A tf command that writes', () => {
  /** GitHub takes each write at once, so what is left is tf's own time. */
  test.each([
    ['set theme light'],
    ['claim 91'],
    ['dispatch plain'],
    ['close 91'],
  ])('tf %s', async command => {
    expect(await median(command.split(' '))).toBeLessThan(BUDGET_MS);
  });

  /** The mod asks this before each agent it starts. Another session is active here, so tf refuses, which is an answer. */
  test('tf write', async () => {
    const { cwd, env } = tf();
    const ms = await medianOf(() =>
      timed(async () => {
        const { stderr } = await runTf(
          cwd,
          env,
          'write',
          'agent',
          '--session',
          '1',
        );
        if (!stderr.startsWith('tf: read-only:')) {
          throw new Error(`tf write did not answer: ${stderr}`);
        }
      }),
    );
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  /** The release button waits on this one (#1538). */
  test('tf release', async () => {
    expect(await median(['release', tf().sha])).toBeLessThan(BUDGET_MS);
  });
});
