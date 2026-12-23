import type { EngineInterface } from 'claude-code';

import { clearBusy, markBusy } from './busy';
import { exited, FAILED } from './failure';
import { askLoop } from './pane-read';
import type { Release } from '../types';
import { refusal } from './session';

// Kevin confirms a release in a dialog; tf cuts it at main's head.
export async function cut($: EngineInterface, cwd: string | undefined, { due, sha, tag, since }: Release) {
  if (!(due && sha)) {
    $.ui.toast('tf: no release due');
    return;
  }
  const answer = await $.ui.ask(`${since}. Release ${sha.slice(0, 7)} as ${tag}?`, ['Release', 'Cancel']).catch(() => 'Cancel');
  if (answer !== 'Release') {
    return;
  }
  markBusy($, 'release');
  try {
    const refused = await refusal($, cwd, 'release');
    if (refused) {
      $.ui.toast(`tf: no release: ${FAILED[refused]}`);
      return;
    }
    const path = `/release?sha=${sha}`;
    const cutting = await askLoop($, cwd, 'POST', path);
    const failure =
      cutting?.status === 200
        ? undefined
        : exited($, ['POST', path], { exitCode: cutting?.status ?? 0, stderr: String(cutting?.body.error ?? 'no loop answers') });
    const name = tag ?? sha.slice(0, 7);
    $.ui.toast(failure ? `tf: couldn't release ${name}: ${FAILED[failure]}` : `tf: released ${name}`);
  } finally {
    clearBusy($, 'release');
  }
}
