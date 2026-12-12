/**
 * The status row's release button and menu; a session that isn't the active one says so and writes nothing (#625).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall';
import { test } from 'curtaincall/vitest';
import { expect } from 'vitest';
import { isGithubWrite, startReadOnly } from '../../utils/claude-code.ts';
import { answerDialog } from '../../dialog-grace.ts';
import { requestLog } from '../../utils/proxy.ts';

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The fixed label for a refused write, not tf's own words (#835).
const REFUSED = 'read-only: another session is active';

type Term = Awaited<ReturnType<typeof startReadOnly>>['term'];

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toBeHighlighted({ timeout });

// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests running \(plain\)(?= +review)/;

// A key sent as the ring lands can be dropped, so it is pressed again until the ring reaches `to` (#3718).
const press = async (term: Term, key: string, to: string | RegExp) => {
  for (let tries = 0; tries < 3; tries += 1) {
    term.write(key);
    const moved = await ringOn(term, to, 5000).then(
      () => true,
      () => false,
    );
    if (moved) {
      return;
    }
  }
  await ringOn(term, to);
};

/**
 * Goes all the way through the release dialog and confirms, so the refusal comes from the session, not from a dialog that
 * never opened. No GitHub write follows.
 */
test('A read-only session cuts no release when Kevin confirms one', async ({ terminal }) => {
  const { term, log } = await startReadOnly(terminal, { mod, fixture: 'pr-pane/release-due' });
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  await press(term, '\x1b[A', STATUS);
  await press(term, '\x1b[C', /review(?= +release)/);
  await press(term, '\x1b[C', /release due(?= +🤖)/);
  term.write('\r');
  await expectTerminal(term.getByText(/Release ccccccc as v\d{4}\.\d{2}\.\d{2}-ccccccc\?/)).toBeVisible();
  await expectTerminal(term.getByText('❯ 1. Release')).toBeVisible();
  await answerDialog(term);
  await expectTerminal(term.getByText(`tf: no release: ${REFUSED}`)).toBeVisible({ timeout: 15_000 });
  expect(requestLog(log).filter(isGithubWrite)).toEqual([]);
}, 60_000);

// ctrl+x tab rings the first issue; Up rings the status, and Enter on that opens its menu.
const pickInMenu = async (term: Term, items: RegExp[]) => {
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  await press(term, '\x1b[A', STATUS);
  term.write('\r');
  await expectTerminal(term.getByText('plain run')).toBeVisible();
  for (const item of items) {
    const ringed = await ringOn(term, item, 100).then(
      () => true,
      () => false,
    );
    if (!ringed) {
      await press(term, '\x1b[B', item);
    }
  }
  term.write('\r');
};

/** Picking plain run from the status menu shows the fixed read-only label and dispatches nothing on GitHub. */
test('A read-only session dispatches no tests run from the status menu', async ({ terminal }) => {
  const { term, log } = await startReadOnly(terminal, { mod, fixture: 'pr-pane/status-menu' });
  await pickInMenu(term, [/plain run/]);
  await expectTerminal(term.getByText(`tf: couldn't start a plain run: ${REFUSED}`)).toBeVisible({ timeout: 15_000 });
  expect(requestLog(log).filter(isGithubWrite)).toEqual([]);
}, 60_000);
