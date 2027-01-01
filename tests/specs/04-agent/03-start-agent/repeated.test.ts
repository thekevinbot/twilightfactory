/**
 * One issue's agent asked for several times, as when tf's loop doesn't see the first start yet (#1854). Seen through
 * Claude Code with tf's mod, with the issues in the sync's store (#3396) and a model WireMock answers.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  agentWorld,
  asked,
  issue91,
  modWithCli,
} from '../../../utils/agent-world.ts';
import { claudePerTest, openIssue } from '../../../utils/claude.ts';
import { timeLeft } from '../../../utils/until.ts';

const HOOK_MS = 60_000;

const met = (what: string, done: () => boolean | Promise<boolean>) =>
  vi.waitFor(
    async () => {
      if (!(await done())) {
        throw new Error(`not yet: ${what}`);
      }
    },
    { timeout: timeLeft(), interval: 10 },
  );

/** Repeated start requests for one issue start only one subagent (#1854). */
describe('Repeated start requests', () => {
  const witness = (labels: string[] = []) =>
    openIssue(92, 'Fix another thing', { labels });
  // The loop asks again while the task's read is slow, and once more after the start.
  const claude = claudePerTest({
    modelDelayMs: 60_000,
    world: async () => {
      const made = await agentWorld();
      return { ...made, files: { ...made.files, ...witness() } };
    },
    plugin: modWithCli(`
      const { writeFileSync } = await import('node:fs');
      const { Server } = await import('node:http');
      const emit = Server.prototype.emit;
      Server.prototype.emit = function (name, request, ...rest) {
        if (name === 'request' && request.url.startsWith('/prompt')) {
          setTimeout(() => emit.call(this, name, request, ...rest), 100);
          return true;
        }
        return emit.call(this, name, request, ...rest);
      };
      const write = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk, ...rest) => {
        if (/^agent: start /.test(chunk)) {
          for (const ms of [20, 50]) {
            setTimeout(() => write(chunk), ms);
          }
          setTimeout(() => {
            write(chunk);
            writeFileSync('.git/repeated', '');
          }, 400);
        }
        return write(chunk, ...rest);
      };
    `),
  });

  beforeEach(async () => {
    const { cwd, seed } = claude();
    await seed(issue91(['claim']));
    await met('the last repeat', () =>
      existsSync(path.join(cwd, '.git/repeated')),
    );
    // The mod takes requests in turn, so with #92's agent started it has taken every repeat for #91.
    await seed(witness(['claim']));
    await met(
      'the agent on #92',
      async () => (await asked(claude(), 'Work on issue #92')) > 0,
    );
  }, HOOK_MS);

  /** While a start is slow, the loop's wait for it runs out and it asks for the issue's agent again. The later asks must not start a second agent (#1854). */
  test('start only one subagent while it is starting or working', async () => {
    expect(await asked(claude(), 'Work on issue #91')).toBe(1);
  });
});
