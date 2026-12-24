import type { EngineInterface } from 'claude-code';

import { clearBusy, markBusy } from './busy';
import { FAILED } from './failure';
import { tellLoop } from './pane-read';
import type { Release } from '../types';
import { refusal } from './session';

// Whether the question is up, or the release under way, so a second Enter or click asks nothing.
let cutting = false;

// Kevin confirms a release in a dialog; tf cuts it at main's head.
export async function cut($: EngineInterface, cwd: string | undefined, release: Release) {
  if (cutting) {
    return;
  }
  cutting = true;
  try {
    await confirmCut($, cwd, release);
  } finally {
    cutting = false;
  }
}

async function confirmCut($: EngineInterface, cwd: string | undefined, { due, sha, tag, since }: Release) {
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
    const failure = await tellLoop($, cwd, `/release?sha=${sha}`);
    const name = tag ?? sha.slice(0, 7);
    $.ui.toast(failure ? `tf: couldn't release ${name}: ${FAILED[failure]}` : `tf: released ${name}`);
  } finally {
    clearBusy($, 'release');
  }
}
