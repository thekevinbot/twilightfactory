/**
 * Claude Code lists the agents at work under its prompt, by their type: every agent tf starts would read `tf:tf-worker`.
 * So tf names each row after its issue, and an agent that an issue's agent started after that issue and its number
 * (#1719). Seen through Claude Code with tf's mod (#3396).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import {
  agentAtWork,
  agentWorld,
  stateFileOf,
} from '../../../utils/agent-world.ts';
import { sharedClaude, shown } from '../../../utils/claude.ts';
import { answerModel, scriptModel } from '../../../utils/model.ts';
import { KEY, takeKeys } from '../../../utils/pane.ts';

const ASK = 'please research';
const RESEARCH = 'You research the repo.';
const READ_TESTS = 'You read the tests.';

// The checkout's own settings let an agent start others, so Claude Code asks nobody.
const world = async () => {
  const made = await agentWorld();
  mkdirSync(path.join(made.cwd, '.claude'), { recursive: true });
  writeFileSync(
    path.join(made.cwd, '.claude/settings.json'),
    JSON.stringify({ permissions: { allow: ['Agent', 'Read'] } }),
  );
  return made;
};

const starting = (description: string, prompt: string, id: string) => ({
  id,
  tool: 'Agent',
  input: {
    description,
    prompt,
    subagent_type: 'general-purpose',
    run_in_background: true,
  },
});

/**
 * #91's agent is at work and has started one of its own, and so has the chat. #91's agent is the one on the screen: Claude
 * Code lists what an agent started only then.
 */
describe('The agents under the prompt', () => {
  const claude = sharedClaude({ modelDelayMs: 0, world });
  beforeAll(async () => {
    await agentAtWork(claude());
    const { cwd, github, term } = claude();
    const reads = {
      tool: 'Read',
      input: { file_path: stateFileOf(cwd, 91) },
    };
    await answerModel(github.token, { has: RESEARCH, without: ASK }, reads);
    await answerModel(
      github.token,
      { has: READ_TESTS, without: 'Work on issue #91' },
      reads,
    );
    await scriptModel(github.token, { has: ASK }, [
      starting('Look into trains', RESEARCH, 'toolu_chat_end'),
    ]);
    await scriptModel(github.token, { has: 'Work on issue #91' }, [
      starting('Read the tests', READ_TESTS, 'toolu_issue_end'),
    ]);
    term.write(ASK);
    await shown(term.getByText(ASK), 30_000);
    term.write(KEY.enter);
    await shown(term.getByText('◯ general-purpose'), 30_000);
    await takeKeys(term, '#91 Fix the thing');
    term.write(KEY.enter);
    await shown(term.getByText('agent · running'), 30_000);
    term.write(KEY.enter);
    await shown(term.getByText('● issue #91'), 30_000);
  }, 60_000);

  /** Named like its issue and numbered, as Kevin asked, with the time and tokens Claude Code gives a row (#1719). */
  test("One that an issue's agent started has the issue's number and its own", async () => {
    const { term } = claude();
    await shown(
      term.getByText(
        /└ ◯ issue #91 → 1 {2}Read the tests +\d+s · ↓ \S+ tokens/,
      ),
    );
  });

  /** tf has nothing to say of an agent it didn't start, so that one keeps Claude Code's own row (#1719). */
  test("One that the chat started keeps Claude Code's own row", async () => {
    const { term } = claude();
    await shown(
      term.getByText(
        /◯ general-purpose {2}Look into trains +\d+s · ↓ \S+ tokens/,
      ),
    );
  });
});
