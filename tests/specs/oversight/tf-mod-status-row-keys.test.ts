/**
 * Keyboard moves on the status row: up from the list reaches it, and left and right walk its buttons (#954).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { proxyEnv, proxyRequests } from '../../utils/proxy.ts';
import { gitRepo } from '../../utils/repos.ts';

const COLS = 160;

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

const ringOn = (term: ReturnType<typeof startClaude>, text: string | RegExp) => expectTerminal(term.getByText(text)).toBeHighlighted({ timeout: 15_000 });

// The status line under the prompt repeats the status, and a title can say review, so each is matched on the status row.
const STATUS = /tests running \(plain\)(?= +review)/;
const REVIEW = /review(?= +release)/;
const RELEASE = /release(?: due)?(?= +🤖)/;

/** Walks status, review, release and back, one key at a time, so each button is reachable without a mouse. */
test('Up from the first issue rings the status, and left and right walk the status row', async ({ terminal }) => {
  const { log } = await proxyRequests();
  const term = startClaude(terminal, {
    mod,
    env: { ...proxyEnv('claude-code/issue-row-robot-long', log), GH_TOKEN: 'gho_mod' },
    cols: COLS,
    cwd: await gitRepo(),
  });
  await expectTerminal(term.getByText(/review +release/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/#91 /)).toBeVisible({ timeout: 15_000 });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  term.write('\x1b[A');
  await ringOn(term, STATUS);
  term.write('\x1b[C');
  await ringOn(term, REVIEW);
  term.write('\x1b[C');
  await ringOn(term, RELEASE);
  term.write('\x1b[D');
  await ringOn(term, REVIEW);
  term.write('\x1b[D');
  await ringOn(term, STATUS);
}, 60_000);
