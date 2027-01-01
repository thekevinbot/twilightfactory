import type { Register } from 'claude-code';
import { agentEnded } from './agent-requests';
import { refreshAgents } from './pane';
import { withPremise } from './worker-guard';

// The session's agents, as they start, end and report.
export function agentHooks(on: Parameters<Register>[0]) {
  // The issue rows and the issue view's agent row follow agents as they start and stop.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e);
    void refreshAgents($).catch(() => undefined);
    $.ui.invalidate('ui.render');
    return started;
  });

  // tf's machines read a tf-worker's end from its state file (#805).
  on('turn.complete', async ($, e, next) => {
    const ended = await next(e);
    if (e.agentId) {
      await agentEnded($, e.agentId, e.reason === 'answer').catch(() => undefined);
    }
    return ended;
  });

  on('agent.report', async ($, e, next) => {
    const reported = await withPremise($, e, await next(e));
    $.ui.invalidate('ui.render');
    return reported;
  });
}
