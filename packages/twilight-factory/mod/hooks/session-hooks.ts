import { atom, read, update } from 'claude-code';
import type { Register } from 'claude-code';
import { agentEnded, agentRequest, followTranscripts } from './agent-requests';
import { serveStarts } from './agents';
import { STEADY_MS, backoff } from './backoff';
import { serveToggles } from './epics';
import { FADE_MS, HOLD_MS, envMs } from './fade';
import { nextChange, readPane, runsAlready } from './pane-read';
import { cliPath, wanted } from './format';
import { STALE_MS, restarting, snapshotAge } from './pane-look';
import { closedStatuses, rereadCrashedIssue, resumeFading, trackClosed } from './issue-list';
import { messageOf } from './failure';
import { findHome } from './home';
import { claudeProcess, loopOutput, originRepo, runSync } from './loop';
import { followNotices } from './notices';
import { PANE, TITLE, refreshAgents, resize, session } from './pane';
import { isSpare, offInBackground } from './session';
import { keepShownReviewServed } from './review';
import { relayAgain, relayChat } from './session-chat';
import { serveViews } from './status-row';
import { about } from './prompts';
import { withPremise } from './worker-guard';
import type { Opened, Snapshot } from '../types';

const opened = atom({ plugin: 'tf', key: 'opened' } as const, { number: 0 } as Opened, { shape: 'opened-1' });
const snapshot = atom({ plugin: 'tf', key: 'snapshot' } as const, { issues: [] } as Snapshot, { shape: 'snapshot-2' });

// A read that failed to list the issues closed none of them.
const readIssues = (value: Snapshot | undefined) => (value && !(value.error || value.issuesError) ? value.issues : undefined);

const REFRESH_MS = 60_000;
const AGENTS_MS = 500;

// The session's hooks: its start runs the loop, follows its output and reads the state, and a loaded session reads it again.
// The rest follow agents and add tf to the prompt.
export function sessionHooks(on: Parameters<Register>[0]) {
  // One refresh at a time: a slow one must not overlap the next tick, or it starts a second agent in a worktree.
  // A change during a refresh folds into one more after it, since that refresh may have read GitHub before it.
  let refreshing = false;
  let again: 'tick' | 'github' | undefined;
  // One loop per session, started once the repository is known, and again after it crashes.
  let looping = false;
  // And one reader of GitHub, the same way.
  let syncing = false;
  let syncStarted = 0;
  // Why it last died. It stands until a new one has read GitHub or stayed up a while, so the pane doesn't flicker between crashes.
  let syncCrash: string | undefined;
  const syncFailure = (): Partial<Snapshot> =>
    syncCrash === undefined || (syncing && Date.now() - syncStarted >= STEADY_MS) ? {} : { failure: 'crashed', failureDetail: syncCrash };
  let loopStarted = 0;
  // Set once session.start has run; /clear binds a new session with the atoms reset and raises no session.start (#927).
  let reread: (() => Promise<void>) | undefined;

  on('session.start', async ($, e, next) => {
    if (await isSpare($).catch(() => false)) {
      return offInBackground($, () => next(e));
    }
    const home = await findHome($, e.cwd);
    session.cwd = home;
    void serveStarts($, home);
    void serveToggles($);
    void serveViews($);
    const cli = cliPath($.plugin.root);
    // What the loop said last. Every write takes it from here: of writes made at once an older one can land last, or one not
    // at all, and a loop still answers reads after it said it is restarting (#3396).
    const { noticeDetail, restarting: since } = await read($, snapshot);
    let said: Pick<Snapshot, 'noticeDetail' | 'restarting'> = { noticeDetail, restarting: since };
    // The next notice or read draws what a failed update missed.
    const mark = (change: Partial<Snapshot>) =>
      void update($, snapshot, last => ({ ...last, ...change, ...said }))
        .then(() => resize($))
        .catch(() => undefined);
    const say = (change: typeof said) => {
      said = { ...said, ...change };
      mark({});
    };
    const sync = () => {
      if (syncing) {
        return;
      }
      syncing = true;
      syncStarted = Date.now();
      void runSync($, cli, home, () => {
        if (syncCrash !== undefined) {
          syncCrash = undefined;
          void refresh('github');
        }
      })
        .then(() => undefined, messageOf)
        .then(crash => {
          syncing = false;
          syncCrash = crash;
          if (crash !== undefined) {
            mark(syncFailure());
            // The next refresh starts it again.
            retry();
          }
        });
    };
    const follow = () => {
      if (looping) {
        return;
      }
      looping = true;
      loopStarted = Date.now();
      void followNotices($, loopOutput($, cli, home), {
        onChange: () => void refresh('github'),
        onRestart: () => say({ restarting: Date.now() }),
        onLine: line => {
          // The new loop listens, so the read this line brings is its own.
          if (line === 'changed: loop') {
            said = { ...said, restarting: undefined };
          }
          void agentRequest($, home, line);
        },
        onOutput: output => say({ noticeDetail: output }),
      })
        .catch((error: unknown) => mark({ failure: 'crashed', failureDetail: messageOf(error) }))
        .then(() => {
          // The next refresh starts it again: after a crash, or beside an older session, whose loop may have ended with it.
          looping = false;
          said = { ...said, restarting: undefined };
          retry();
        });
    };
    session.hold = envMs(await $.env.get('TF_FADE_HOLD_MS'), HOLD_MS);
    session.duration = Number(await $.env.get('TF_FADE_MS')) || FADE_MS;
    const pinned = envMs(await $.env.get('TF_SPIN_FRAME'), -1);
    session.spinFrame = pinned < 0 ? undefined : pinned;
    // This session's Claude Code process, once the loop is started.
    let claude: string | undefined;
    let retrying = false;
    const waits = backoff();
    // Reads whatever the pane shows: a failure while the loop starts is not drawn, so a tick would not read again.
    const retry = () => {
      if (retrying) {
        return;
      }
      retrying = true;
      $.clock.after(waits.next(), () => {
        retrying = false;
        void refresh('github');
      });
    };
    // An older session's loop says nothing here, so this one waits for its next change, and takes over once that loop is gone.
    let watching = false;
    let seen = -1;
    const watch = async () => {
      if (watching) {
        return;
      }
      watching = true;
      const count = await nextChange($, home, seen);
      watching = false;
      seen = count ?? -1;
      if (count === undefined) {
        retry();
        return;
      }
      waits.worked();
      void refresh('github');
    };
    const loop = async () => {
      const repo = await originRepo($, home).catch(() => undefined);
      if (!repo) {
        return;
      }
      // From origin, not a state read, so a `tf state` that hangs can't keep agents from starting (#1218).
      const [loopRuns, syncRuns] = await Promise.all([looping || runsAlready($, home, 'loop'), syncing || runsAlready($, home, 'sync')]);
      if (!syncRuns) {
        sync();
      }
      if (!loopRuns) {
        follow();
      } else if (!looping) {
        void watch();
      }
      claude ??= await claudeProcess($).catch(() => undefined);
    };
    const nextTry = (worked: boolean) => {
      if (!worked) {
        retry();
      } else if (looping && Date.now() - loopStarted >= STEADY_MS) {
        waits.worked();
      }
    };
    const timeoutMs = envMs(await $.env.get('TF_STATE_TIMEOUT_MS'), 0);
    const readGithub = async () => {
      // Named, so the answer says whether this session may write (#1281).
      const { value, failure, detail } = await readPane<Snapshot>($, 'state', { cwd: home, session: claude }, timeoutMs ? { timeoutMs } : undefined);
      const { issues: previous } = await read($, snapshot);
      const listed = readIssues(value);
      const statuses = listed && (await closedStatuses($, previous, listed));
      // A failed read keeps the issues last shown, and while the loop restarts on new code it shows no failure (#1278).
      // Nor while a loop just started has yet to listen: its `changed: loop` line brings the next read.
      const starting = Date.now() - loopStarted < STEADY_MS && /ECONNREFUSED|ENOENT/.test(detail ?? '');
      const failed = (last: Snapshot) => (restarting(last) || starting ? last : { ...last, failure, failureDetail: detail });
      await update($, snapshot, last => (value ? { ...value, ...syncFailure(), ...said } : failed(last)));
      if (statuses) {
        await trackClosed($, previous, listed, statuses);
      }
      await resize($);
      nextTry(value !== undefined && !syncFailure().failure);
    };
    // A tick reads GitHub only to retry a failed read or one half way to stale (#1238); changes come from the loop (#749).
    // Says whether it drew a state read.
    const refreshOnce = async (github: boolean) => {
      await loop().catch(() => undefined);
      const shown = await read($, snapshot);
      const reading = github || shown.failure || shown.error || shown.restarting !== undefined || snapshotAge(shown) >= STALE_MS / 2;
      if (reading) {
        await readGithub();
      }
      const after = await read($, snapshot);
      if (!(after.failure || after.error)) {
        await rereadCrashedIssue($).catch(() => undefined);
      }
      return Boolean(reading);
    };
    const refresh = async (reason: 'tick' | 'github') => {
      again = again === 'github' ? again : reason;
      if (refreshing) {
        return;
      }
      refreshing = true;
      let drewRead = false;
      try {
        while (again) {
          const github = again === 'github';
          again = undefined;
          drewRead = (await refreshOnce(github)) || drewRead;
        }
      } finally {
        refreshing = false;
      }
      // A spec waits on this, not a set time, before it checks what the pane drew (#3681).
      if (drewRead) {
        $.ui.log('tf: drew the newest state read', { to: 'debug' });
      }
    };
    await $.command.register({ name: 'twilightfactory', description: 'Show twilight factory: the state of main and the issues' });
    void $.ui.open({ id: PANE, title: TITLE });
    reread = () => refresh('github');
    void refresh('github');
    // GitHub's changes come from tf's loop (followNotices). The clock stands for the inputs no event reaches: the agents'
    // worktrees, git, and a loop that isn't running.
    $.clock.every(envMs(await $.env.get('TF_REFRESH_MS'), REFRESH_MS) || REFRESH_MS, () => void refresh('tick'));
    $.clock.every(AGENTS_MS, () => void refreshAgents($).catch(() => undefined));
    void followTranscripts($).catch(() => undefined);
    void relayChat($).catch(() => undefined);
    void keepShownReviewServed($).catch(() => undefined);
    await resumeFading($);
    return next(e);
  });

  on('session.load', async ($, e, next) => {
    const loaded = await next(e);
    if (loaded.id) {
      void reread?.();
      void relayAgain($).catch(() => undefined);
    }
    return loaded;
  });

  on('prompt.compose', async ($, e, next) => {
    const { sections } = await next(e);
    const { repo } = await read($, snapshot);
    return { sections: [...sections, { id: 'tf:about', text: about(repo), scope: 'session' as const }] };
  });

  on('command.run', { command: 'twilightfactory' }, async $ => {
    session.paneRows = wanted(await read($, snapshot), await read($, opened));
    await $.ui.open({ id: PANE, title: TITLE, rows: session.paneRows });
    return { text: 'tf pane opened' };
  });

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
