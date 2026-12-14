/**
 * The docs site publishes only from tested commits on main (#1525).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** The site describes main as it is, so it must not publish a commit whose tests failed. */
test('The docs site publishes only from a main commit whose tests passed', () => {
  const file = path.join(root, '.github/workflows/docs.yml');
  expect(existsSync(file)).toBe(true);
  const workflow = parse(readFileSync(file, 'utf8'));
  expect(workflow.on).toEqual({ workflow_run: { workflows: ['Tests'], types: ['completed'], branches: ['main'] } });
  const jobs = Object.values(workflow.jobs) as { if?: string }[];
  expect(jobs[0].if).toContain("github.event.workflow_run.conclusion == 'success'");
});
