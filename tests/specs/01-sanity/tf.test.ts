/** The `tf` command runs at all. If these fail, nothing else in tf works. */
import { expect } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';

/** `tf --version` prints a version. */
test('It shows its version', async ({ terminal }) => {
  await expect(
    terminal('tf --version').getByText(/\d+\.\d+\.\d+/),
  ).toBeVisible();
});

/** `tf --help` prints its usage. */
test('It shows help', async ({ terminal }) => {
  await expect(terminal('tf --help').getByText('Usage: tf')).toBeVisible();
});
