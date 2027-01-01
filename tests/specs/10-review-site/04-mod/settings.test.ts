/**
 * The status row's gear opens tf's settings over the page (#2108). One that is on or off is a switch, and any other is
 * a field, as in the terminal (#1004).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { beforeEach, describe, expect, test } from 'vitest';
import { modTab } from '../../../utils/mod-tab.ts';

const popover = (page: Page) => page.locator('header.status-bar .pane-popover');
const field = (page: Page, name: string) =>
  popover(page).getByRole('textbox', { name });

/** The settings are open, with a text and a number saved. */
describe('A setting that is not on or off', () => {
  const tab = modTab(
    { 'state.json': { theme: 'light', limit: 80 } },
    'header.status-bar .status-row .emoji:text("🟢")',
  );
  const saved = async () =>
    JSON.parse(
      await readFile(
        path.join(tab().cwd, '.twilightfactory/state.json'),
        'utf8',
      ),
    );
  beforeEach(async () => {
    const { page } = tab();
    await page.getByRole('button', { name: 'settings' }).click();
    await field(page, 'theme').waitFor();
  }, 60_000);

  /** The field holds what is saved, and Enter saves what Kevin made of it (#2108). */
  test('What is typed is saved with Enter', async () => {
    const { page } = tab();
    expect(await field(page, 'theme').inputValue()).toBe('light');
    await field(page, 'theme').fill('dark');
    await field(page, 'theme').press('Enter');
    await expect.poll(saved, { interval: 10 }).toMatchObject({ theme: 'dark' });
  });

  /** tf reads a limit as a number, so 90 typed in a field must not be saved as text (#2108). */
  test('Its save button saves it too, and a number stays a number', async () => {
    const { page } = tab();
    await field(page, 'limit').fill('90');
    await popover(page)
      .locator('.setting', { hasText: 'limit' })
      .getByRole('button', { name: 'save' })
      .click();
    await expect.poll(saved, { interval: 10 }).toMatchObject({ limit: 90 });
  });

  /** Kevin would take a setting he typed as saved, so tf says when it isn't, and why. */
  test('One tf cannot save says so', async () => {
    const { page } = tab();
    await page.route('**/api/settings?*', route =>
      route.fulfill({ status: 500, json: { error: 'the disk is full' } }),
    );
    await field(page, 'theme').fill('blue');
    await field(page, 'theme').press('Enter');
    await page
      .locator('.mod-pane .toast')
      .getByText("tf: couldn't set theme: the disk is full", { exact: true })
      .waitFor();
  });
});
