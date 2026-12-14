/**
 * The status row's review and release buttons, beside the state of main (#571).
 */
import { fileURLToPath } from 'node:url';
import { expect as expectTerminal } from 'curtaincall-cli';
import { test } from 'curtaincall-cli/vitest';
import { expect } from 'vitest';
import { startClaude } from '../../utils/claude-code.ts';
import { wiremockEnv, wiremockRequests, requestLog } from '../../utils/wiremock.ts';
import { gitRepo } from '../../utils/repos.ts';

// Claude Code's question dialog drops answer keys read within a grace of the frame that draws it: 150 ms, or 600 ms when
// it comes back from behind the prompt or a field. Nothing on screen marks the grace's end, so Enter goes again until
// the dialog closes (#3465).
const answerDialog = async (term: ReturnType<typeof startClaude>, option: string) => {
  for (let tries = 0; tries < 5; tries += 1) {
    term.write('\r');
    const closed = await expectTerminal(term.getByText(option))
      .notToBeVisible({ timeout: 700 })
      .then(
        () => true,
        () => false,
      );
    if (closed) {
      return;
    }
  }
  await expectTerminal(term.getByText(option)).notToBeVisible();
};

const mod = fileURLToPath(new URL('../../../packages/twilight-factory/mod', import.meta.url));

// In release-due, main's head is c…, with 3 commits since v2026.11.01-aaaaaaa. Main only moves on a passing train, so its head is the release (#1810).
const HEAD = 'c'.repeat(40);

const isRelease = ({ method, url }: { method: string; url: string }) => method === 'POST' && url.endsWith('/releases');

const start = async (terminal: Parameters<typeof startClaude>[0]) => {
  const { log, next } = await wiremockRequests();
  const env = { ...wiremockEnv('pr-pane/release-due', log, 'gho_mod') };
  const term = startClaude(terminal, await gitRepo(), mod, env, { cols: 160 });
  await expectTerminal(term.getByText(/Claude Code v\d/)).toBeVisible({ timeout: 15_000 });
  await expectTerminal(term.getByText(/tests running \(plain\)\s+review\s+release due/)).toBeVisible({ timeout: 15_000 });
  return { term, log, next };
};

const ringOn = (term: ReturnType<typeof startClaude>, text: string | RegExp, timeout = 15_000) =>
  expectTerminal(term.getByText(text)).toHaveStyle({ reverse: true }, { timeout });

// The status line under the prompt repeats the status, so only the pane's row, the one with the buttons, counts.
const STATUS = /tests running \(plain\)(?= +review)/;

// The release test starts its own session: once it cuts a release, the status row may no longer say one is due.
const session = start;

// Down from the status row rings the first issue, and Escape there gives the prompt the keys back.
// A Down sent as the ring lands can be dropped, so it is pressed again until #91 holds the ring (#3718).
const backToPrompt = async (term: ReturnType<typeof startClaude>) => {
  for (let tries = 0; tries < 3; tries += 1) {
    term.write('\x1b[B');
    const moved = await ringOn(term, /#91 /, 5000).then(
      () => true,
      () => false,
    );
    if (moved) {
      break;
    }
  }
  await ringOn(term, /#91 /);
  term.write('\x1b');
  await expectTerminal(term.getByText(/#91 /)).toHaveStyle({ reverse: false }, { timeout: 15_000 });
};

/** With a release due, both buttons show on the same row as main's state. */
test('It shows the review and release buttons on the status row, beside the state of main', async ({ terminal }) => {
  const { term } = await session(terminal);
  await expectTerminal(term.getByText(/review\s+release due/)).toBeVisible();
});

/** The review site runs locally, so the pane shows its localhost URL; Enter again, on the ring's back button, closes it. */
test("Enter on the review button opens the review site's URL, and back closes it", async ({ terminal }) => {
  const { term } = await session(terminal);
  // ctrl+x tab gives the pane the keys and rings the first issue; Up rings the status, and right walks the row.
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  term.write('\x1b[A');
  await ringOn(term, STATUS);
  term.write('\x1b[C');
  await ringOn(term, /review(?= +release)/);
  term.write('\r');
  await expectTerminal(term.getByText(/http:\/\/localhost:\d+\//)).toBeVisible({ timeout: 15_000 });
  // The ring starts on the way back. Enter before it lands there missed back and left the URL up (#2810).
  await ringOn(term, '← back');
  term.write('\r');
  await expectTerminal(term.getByText(/http:\/\/localhost:\d+\//)).notToBeVisible();
  await expectTerminal(term.getByText(/review\s+release due/)).toBeVisible();
  await backToPrompt(term);
});

/**
 * In release-due, main's head is c…, with 3 commits since v2026.11.01-aaaaaaa. Main only moves on a passing train, so its
 * head is the release (#1810). Nothing posts until Kevin confirms.
 */
test("Enter on the release button asks first, and confirming cuts a GitHub Release at main's head", async ({ terminal }) => {
  const { term, log, next } = await start(terminal);
  term.write('\x18');
  term.write('\t');
  await ringOn(term, /#91 /);
  term.write('\x1b[A');
  await ringOn(term, STATUS);
  term.write('\x1b[C');
  await ringOn(term, /review(?= +release)/);
  term.write('\x1b[C');
  await ringOn(term, /release due(?= +🤖)/);
  term.write('\r');
  await expectTerminal(term.getByText(/Release ccccccc as v\d{4}\.\d{2}\.\d{2}-ccccccc\?/)).toBeVisible();
  await expectTerminal(term.getByText('3 commits since v2026.11.01-aaaaaaa')).toBeVisible();
  expect(requestLog(log).filter(isRelease)).toEqual([]);
  await expectTerminal(term.getByText('❯ 1. Release')).toBeVisible();
  await answerDialog(term, '❯ 1. Release');
  const release = JSON.parse((await next(isRelease)).body);
  expect(release.target_commitish).toBe(HEAD);
  expect(release.tag_name).toMatch(/^v\d{4}\.\d{2}\.\d{2}-ccccccc$/);
});
