/**
 * What tf tells the models it works with, read from the calls Claude Code makes to a model WireMock answers. The session
 * Kevin talks to and the agents tf starts each sign their work with their model (#1359), and an agent's report reaches the
 * session as a claim to check (#1244).
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { agentAtWork, agentWorld, asked } from '../../../utils/agent-world.ts';
import { claudePerTest, shown } from '../../../utils/claude.ts';
import { answerModel } from '../../../utils/model.ts';
import { timeLeft } from '../../../utils/until.ts';

type Claude = ReturnType<ReturnType<typeof claudePerTest>>;

const HOOK_MS = 60_000;
const SIGNED = '`Model: <provider>/<model id>`';
const REPORT = 'Issue #91 is already done.';

// The model calls that hold `text`, as Claude Code sent them.
const calls = async ({ github }: Claude, text: string) =>
  (await github.requests())
    .filter(
      ({ absoluteUrl, body }) =>
        absoluteUrl.includes('/v1/messages') && body.includes(text),
    )
    .map(({ body }) => body);

// Types a prompt and returns once the model was asked something with `text` in it.
const says = async (claude: Claude, prompt: string, text = prompt) => {
  claude.term.write(prompt);
  await shown(claude.term.getByText(prompt));
  claude.term.write('\r');
  await vi.waitFor(
    async () => {
      if ((await asked(claude, text)) === 0) {
        throw new Error(`the model was never asked: ${text}`);
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );
};

/** Which model filed an issue or wrote a commit can be read back from GitHub and git alone (#1359). */
describe('The model behind the work', () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });

  beforeEach(async () => {
    await agentAtWork(claude());
    await says(claude(), 'the widget is broken');
  }, HOOK_MS);

  /** The session is told to end each issue it files with its model, and an agent to end each commit message with its own. */
  test('Is named on each issue the session files and each commit an agent makes', {
    tags: ['real'],
  }, async () => {
    const [session] = await calls(claude(), 'the widget is broken');
    expect(session).toContain(`End every issue you file with a line ${SIGNED}`);
    const [agent] = await calls(claude(), 'Work on issue #91');
    expect(agent).toContain(`End every commit message with a ${SIGNED}`);
  });
});

/** An agent's report is a claim, not a fact, and the session may file or pass on what it says (#1244). */
describe("An issue agent's report", () => {
  const claude = claudePerTest({ modelDelayMs: 0, world: agentWorld });

  beforeEach(async () => {
    const { github } = claude();
    await answerModel(
      github.token,
      { has: 'You are the agent for the widget.', without: 'please take 91' },
      REPORT,
    );
    await answerModel(
      github.token,
      { has: 'please take 91', without: 'tool_use_id' },
      {
        tool: 'Agent',
        input: {
          description: 'issue #91',
          prompt: 'You are the agent for the widget.',
          subagent_type: 'general-purpose',
          run_in_background: false,
        },
      },
    );
    await says(claude(), 'please take 91', REPORT);
  }, HOOK_MS);

  /** The report comes with a reminder to check it against Kevin's decisions first. */
  test('Reaches the session with a reminder to check its premise', async () => {
    const [relayed] = await calls(claude(), REPORT);
    expect(relayed).toContain('please take 91');
    expect(relayed).toContain("check its premise against Kevin's decisions");
  });
});
