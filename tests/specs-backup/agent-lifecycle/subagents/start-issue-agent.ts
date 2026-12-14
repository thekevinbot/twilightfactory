import { expect as expectTerminal } from 'curtaincall-cli';
import type { startTf } from '../../../utils/tf.ts';

type Term = Awaited<ReturnType<typeof startTf>>['term'];

// #91 is the newest open issue, so Up from the input box selects it; a starts its agent, and its row turns 🟡.
export const startIssueAgent = async (term: Term) => {
  await expectTerminal(term.getByText(/#91\s+●/)).toBeVisible({ timeout: 15_000 });
  term.keyUp();
  await expectTerminal(term.getByText(/Esc back · a agent/)).toBeVisible();
  term.write('a');
  await expectTerminal(term.getByText(/#91\s+🟡/)).toBeVisible({ timeout: 15_000 });
};
