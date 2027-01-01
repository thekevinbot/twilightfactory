/**
 * tf pulls new code into the folder Claude Code loaded the mod from, and Claude Code loads the mod again by itself. Kevin
 * never restarts Claude Code for a change to the pane (#983).
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { modWithCli, storedWorld } from '../../../utils/agent-world.ts';
import { openIssue, sharedClaude, shown } from '../../../utils/claude.ts';
import { until } from '../../../utils/until.ts';

const HOOK_MS = 60_000;
const BOOT_MS = 30_000;

// What a merged change to the pane's words does to the mod's files.
const reword = (mod: string, from: string, to: string) => {
  const hooks = path.join(mod, 'hooks');
  for (const name of readdirSync(hooks)) {
    const file = path.join(hooks, name);
    const text = readFileSync(file, 'utf8');
    if (text.includes(from)) {
      writeFileSync(file, text.replaceAll(from, to));
    }
  }
};

/** #41 closes, and while its row fades a merged change gives the release button other words. The hook waits for both. */
describe('When the code of the mod changes under a running session', () => {
  const plugin = modWithCli('');
  const claude = sharedClaude({
    env: { TF_FADE_HOLD_MS: '2000', TF_FADE_MS: '100' },
    plugin,
    world: storedWorld({
      ...openIssue(42, 'Stays open'),
      ...openIssue(41, 'Gets fixed'),
    }),
  });
  let fading = false;
  let left = false;
  beforeAll(async () => {
    const { term, seed } = claude();
    const row = term.getByText('#41 Gets fixed');
    await shown(row, BOOT_MS);
    await shown(term.getByText('release due'), BOOT_MS);
    await seed(
      openIssue(41, 'Gets fixed', {
        state: 'closed',
        stateReason: 'completed',
      }),
    );
    await shown(term.getByText(/✅ +● #41 Gets fixed/), BOOT_MS);
    reword(plugin, 'release due', 'release now');
    await shown(term.getByText('release now'), BOOT_MS);
    fading = row.cells.length > 0;
    left = await until(() => row.cells.length === 0, BOOT_MS);
  }, HOOK_MS);

  /** Merged columns once didn't show, and it looked as if the mod needed a restart (#983). */
  test('The pane shows the change, and keeps its list', async () => {
    const { term } = claude();
    await shown(term.getByText('release now'));
    await shown(term.getByText('#42 Stays open'));
    expect(term.getByText('release due').cells).toEqual([]);
  });

  /** The new code starts with no timer of the old one's, so the row could stay for good (#914). */
  test('A row that was fading still leaves the list', () => {
    expect([fading, left]).toEqual([true, true]);
  });
});
