import type { EngineInterface } from 'claude-code';

import { run } from './home';
import { exited, runOk } from './failure';
import { cliPath } from './format';
import { askLoop } from './pane-read';

let claude: Promise<string> | undefined;

// The Claude Code process this mod runs in: sh's parent.
export function claudePid($: EngineInterface) {
  claude ??= run($, ['sh', '-c', 'echo $PPID']).then(({ stdout }) => stdout.trim());
  return claude;
}

// Claude Code keeps a spare process warm for its next background session, run as `claude bg-spare --bg-spare`,
// and runs each background job as a child of `claude bg-pty-host --bg-pty-host`.
// Nobody sees either, so it must not become tf's active session or start agents (#655, #663).
export async function isSpare($: EngineInterface) {
  const { stdout } = await run($, [
    'sh',
    '-c',
    'tr "\\0" "\\n" < /proc/$PPID/cmdline; echo; tr "\\0" "\\n" < /proc/$(awk "/^PPid/{print \\$2}" /proc/$PPID/status)/cmdline',
  ]);
  const argv = stdout.split('\n');
  return argv.some(arg => ['claude bg-spare', '--bg-spare', 'claude bg-pty-host', '--bg-pty-host'].includes(arg));
}

// Says the mod decided, so a spec can wait on it rather than wait out a session's start (#1320).
export function offInBackground<T>($: EngineInterface, next: () => T) {
  $.ui.log('tf: off in a background session');
  return next();
}

// tf's loop lets one Claude Code session per repository write (#623); every write the mod makes asks it first.
// Returns why the loop refuses, or undefined when the session may write. No loop answering allows it.
export async function refusal($: EngineInterface, cwd: string | undefined, action: string) {
  const session = await claudePid($);
  if (cwd === undefined) {
    return runOk($, ['node', cliPath($.plugin.root), 'write', action, '--session', session], {}, [0, 2]);
  }
  const path = `/write/${action}?session=${encodeURIComponent(session)}`;
  const answer = await askLoop($, cwd, 'POST', path);
  if (!answer || answer.status === 200) {
    return;
  }
  const said = answer.body.readOnly ? `tf: read-only: session ${String(answer.body.session)} is active` : `tf: ${String(answer.body.error)}`;
  return exited($, ['POST', path], { exitCode: answer.status, stderr: said });
}
