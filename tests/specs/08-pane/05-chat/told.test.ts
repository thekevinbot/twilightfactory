/** What tf tells the model behind the chat, read from the request Claude Code sends when Kevin writes to it (#543). */
import { describe, expect, test, vi } from 'vitest';
import { claudePerTest, repo } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

const QUESTION = "what's going on?";

/** The chat of a repository where nothing is happening. */
describe('A question in the chat', () => {
  const claude = claudePerTest({ modelDelayMs: 0 });

  /**
   * The model knows the repository and where to read tf's state and file issues, so Kevin never has to say. Nothing in tf
   * waits on him, so it acts and reports instead of asking (#621), and leaves a failing main to tf (#2464).
   */
  test('reaches the model with what tf is and how to work beside it', async () => {
    const { github, term } = claude();
    term.submit(QUESTION);
    const body = await vi.waitFor(
      async () => {
        const request = (await github.requests()).find(
          ({ absoluteUrl, body: sent }) =>
            absoluteUrl.includes('/v1/messages') &&
            sent.includes(QUESTION) &&
            sent.includes('twilight factory'),
        );
        if (!request) {
          throw new Error('the model was not asked with what tf is');
        }
        return request.body;
      },
      { timeout: timeLeft(), interval: 10 },
    );
    for (const told of [
      `GitHub repository: ${repo}`,
      'tf status',
      'gh issue create',
      'A failing main gets its issue and fixer from tf',
      'Never ask Kevin for permission',
      'Keep replies short.',
    ]) {
      expect(body).toContain(told);
    }
  });
});
