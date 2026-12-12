/** A click on an issue row selects it without opening it (#873). */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { claudeVersion, clickable, startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

// A plain left click, press then release, on the first cell of `text`.
const click = (term: Term, text: string) => {
  const [{ row, col }] = term.getByText(text).cells;
  term.write(`\x1b[<0;${col + 1};${row + 1}M`);
  term.write(`\x1b[<0;${col + 1};${row + 1}m`);
};

/**
 * ctrl+x tab gives the pane the keys first, since a click on a pane that lacks them only hands them over. The fixture
 * lists epic #120 first and plain issue #90 last; clicks are reported only in fullscreen (#873).
 */
test('A click on an issue row moves the ring to it and stays on the list', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const env = { ...proxyEnv('pr-pane/epics', log), GH_TOKEN: 'gho_epics', CLAUDE_CODE_NO_FLICKER: '1' };
  const term = startClaude(terminal, { mod, env, cols: 160, cwd: await gitRepo() });
  await expectTerminal(term.getByText(`Claude Code v${claudeVersion}`)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText('#90 A plain issue')).toBeVisible({ timeout: 15_000 });
  const seenAt = Date.now();
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('#120 Nest the pane')).toBeHighlighted();
  await clickable(seenAt);
  click(term, '#90 A plain issue');
  await expectTerminal(term.getByText('#90 A plain issue')).toBeHighlighted();
  // An opened issue would take the list off the pane, so Up and back on the list's rows show the click opened nothing.
  term.write('\x1b[A');
  await expectTerminal(term.getByText('#120 Nest the pane')).toBeHighlighted();
  term.write('\x1b[B');
  await expectTerminal(term.getByText('#90 A plain issue')).toBeHighlighted();
  expect(term.getByText('Esc back').cells).toEqual([]);
  term.write('\r');
  await expectTerminal(term.getByText('Esc back')).toBeVisible({ timeout: 15_000 });
});
