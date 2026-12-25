/**
 * What tf's loop tells a Claude Code session about writing. Only the session the loop belongs to may write, and any
 * other reads (#623). The mod asks before each action, and agents can ask with these commands (#1281).
 */
import { describe, expect, test } from 'vitest';
import { runTf } from '../../utils/command.ts';
import { warmLoop } from '../../utils/warm-loop.ts';

const tf = warmLoop('acme/widgets');
const command = (...args: string[]) => runTf(tf().cwd, tf().env, ...args);
// The process that started the loop: this one.
const OWNER = String(process.pid);

const warnings = async (session: string) =>
  JSON.parse((await command('state', '--json', '--session', session)).stdout)
    .warnings;

/** One loop, asked for its own session and for another one. */
describe('With a loop running', () => {
  /** A later session finds out from this whose loop it reads (#625). */
  test('tf active names the session the loop belongs to', async () => {
    const { stdout } = await command('active', '--json');
    expect(JSON.parse(stdout)).toEqual({ session: OWNER });
  });

  /** It says nothing when the answer is yes, as the mod reads only its exit code (#1541). */
  test('tf write lets the session it belongs to write, and tells another it is read-only', async () => {
    const [own, other] = await Promise.all([
      command('write', 'agent', '--session', OWNER),
      command('write', 'agent', '--session', '1'),
    ]);
    expect(own).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(other).toEqual({
      code: 1,
      stdout: '',
      stderr: `tf: read-only: session ${OWNER} is active\n`,
    });
  });

  /** The pane draws this warning, so a second session's Kevin sees why its keys do nothing (#1281). */
  test("tf state warns a session that can't write, and no other", async () => {
    await tf().seed();
    const [own, other] = await Promise.all([warnings(OWNER), warnings('1')]);
    expect(own).toEqual([]);
    expect(other).toEqual([
      {
        kind: 'read-only',
        session: OWNER,
        text: 'read-only: another session is active',
      },
    ]);
  });
});
