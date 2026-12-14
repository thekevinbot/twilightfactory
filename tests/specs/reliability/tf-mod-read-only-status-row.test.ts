/**
 * The status row's release button and menu; a session that isn't the active one says so and writes nothing (#625).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { type TerminalFactory, test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { gitRepo } from '../../utils/repos.ts';
import { olderSession } from '../../utils/systemd.ts';
import { requestLog, wiremockEnv, wiremockRequests } from '../../utils/wiremock.ts';

// Claude Code's question dialog drops answer keys read within a grace of the frame that draws it: 150 ms, or 600 ms when
// it comes back from behind the prompt or a field. Nothing on screen marks the grace's end, so Enter goes again until
// the dialog closes (#3465).
const answerDialog = async (term: Term) => {
  for (let tries = 0; tries < 5; tries += 1) {
    term.write('\r');
    const closed = await expectTerminal(term.getByText('❯ 1. Release'))
      .notToBeVisible({ timeout: 700 })
      .then(
        () => true,
        () => false,
      );
    if (closed) {
      return;
    }
  }
  await expectTerminal(term.getByText('❯ 1. Release')).notToBeVisible();
};

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// The fixed label for a refused write, not tf's own words (#835).
const REFUSED = 'read-only: another session is active';
const REPO = 'thekevinscott/twilightfactory';

// A session started while an older one of the repository runs, which the loop then refuses every write (#625).
const startBehindOlder = async (terminal: TerminalFactory, fixture: string, cwd = gitRepo()) => {
  const { log } = await wiremockRequests();
  olderSession(REPO);
  const term = startClaude(terminal, cwd, mod, wiremockEnv(fixture, log, 'gho_mod'), { cols: 160 });
  await expectTerminal(term.getByText(REFUSED)).toBeVisible({ timeout: 20_000 });
  return { term, log, cwd };
};

// A GraphQL query is a POST too; only a mutation writes.
const githubWrites = (log: string) =>
  requestLog(log).filter(
    ({ method, url, body }) => url.includes('api.github.com') && method !== 'GET' && !(url.endsWith('/graphql') && !body.includes('mutation')),
  );

type Term = Awaited<ReturnType<typeof startBehindOlder>>['term'];

const ringOn = (term: Term, text: string | RegExp, timeout = 15_000) => expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });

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
test.skip('A read-only session cuts no release when Kevin confirms one', async ({ terminal }) => {
  const { term, log } = await startBehindOlder(terminal, 'pr-pane/release-due');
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
  expect(githubWrites(log)).toEqual([]);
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
test.skip('A read-only session dispatches no tests run from the status menu', async ({ terminal }) => {
  const { term, log } = await startBehindOlder(terminal, 'pr-pane/status-menu');
  await pickInMenu(term, [/plain run/]);
  await expectTerminal(term.getByText(`tf: couldn't start a plain run: ${REFUSED}`)).toBeVisible({ timeout: 15_000 });
  expect(githubWrites(log)).toEqual([]);
}, 60_000);
