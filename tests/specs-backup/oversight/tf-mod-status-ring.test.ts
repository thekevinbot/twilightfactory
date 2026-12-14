/**
 * The focus ring on a passing main's status must be visible (#1068).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const ringOn = (term: ReturnType<typeof startClaude>, text: string | RegExp) =>
  expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout: 15_000 });

// One look, no wait: the ring has already landed.
const ringOff = (term: ReturnType<typeof startClaude>, text: string | RegExp) =>
  expectTerminal(term.getByText(text)).toHaveStyle({ reverse: false }, { timeout: 100 });

/**
 * A passing main's status reads only its icon, so Up from the list rang it with nothing drawn (#1068). The ring must land
 * on the visible word passing, and not on #91, review, release or ⚙.
 */
test('Up from the first issue rings a passing status where it can be seen', async ({ terminal }) => {
  const { log } = await wiremockRequests();
  const env = { ...wiremockEnv('claude-code/status-ring-green', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/🟢.*release/)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  term.write('\x1b[A');
  await ringOn(term, /passing(?= +review)/);
  await ringOff(term, /#91 /);
  await ringOff(term, /review(?= +release)/);
  await ringOff(term, /release(?: due)?(?= +🤖)/);
  await ringOff(term, '⚙');
}, 60_000);
