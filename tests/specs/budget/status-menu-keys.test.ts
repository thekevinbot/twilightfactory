/**
 * Escape and the arrows on the status row and its menu reach the mod in time on a loaded runner (#3369). Claude Code
 * gives a key's hook 50 ms before it passes the key on, so this is a timing budget. It lives here, on a runner of its
 * own: beside the suite's other workers the busy core held more than this spec's own load, and the key went on before
 * the mod's hook ran at all, failing trains that held no cause (#3603).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { backToList, opens } from '../../utils/pane.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

type Term = ReturnType<typeof startClaude>;

const MENU = 'trigger plain run';

// Enter on the status opens its run menu, and Escape closes it.
const menuOpens = async (term: Term) => {
  term.write('\r');
  await expectTerminal(term.getByText(MENU)).toBeVisible({ timeout: 15_000 });
};
const menuCloses = async (term: Term) => {
  term.write('\x1b');
  await expectTerminal(term.getByText(MENU)).notToBeVisible({ timeout: 15_000 });
};

/**
 * Escape and the arrows reach the mod on a loaded runner. Their hooks read the mod's state before they answered, and
 * past Claude Code's 50 ms the key went on: Escape on the menu handed the keys back to the prompt, and Left moved the
 * session to the background. The spec typed Up again when a press seemed lost, which hid it: Kevin loses that press too
 * (#3349, #3369).
 */
test('Escape and Left reach the status row menu on a loaded runner', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, {
    mod,
    env: { ...proxyEnv('pr-pane/status-menu', log), GH_TOKEN: 'gho_mod' },
    cols: 160,
    cwd: await gitRepo(),
    loaded: true,
  });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 30_000 });
  term.write('\x18');
  term.write('\t');
  await expectTerminal(term.getByText('x close')).toBeVisible({ timeout: 15_000 });
  for (let round = 0; round < 3; round += 1) {
    term.write('\x1b[A');
    await menuOpens(term);
    await menuCloses(term);
    // Escape left the ring on the status, so Enter opens its menu again.
    await menuOpens(term);
    await menuCloses(term);
    // Right rings review, which Enter opens with the ring on its back button.
    term.write('\x1b[C');
    term.write('\r');
    await expectTerminal(term.getByText('copy link')).toBeVisible({ timeout: 15_000 });
    term.write('\r');
    await expectTerminal(term.getByText('copy link')).notToBeVisible({ timeout: 15_000 });
    // Left from review back to the status. Had Right been lost, Left on the status would background the session.
    term.write('g');
    term.write('\x1b[A');
    term.write('\x1b[C');
    term.write('\x1b[D');
    await menuOpens(term);
    await menuCloses(term);
    term.write('\x1b[B');
    await opens(term, 91);
    await backToList(term);
    term.write('g');
  }
}, 240_000);
