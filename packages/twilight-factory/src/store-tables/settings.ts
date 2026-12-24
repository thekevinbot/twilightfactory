import { type Row, type Table, readJson, text } from './table.js';

export const SETTINGS: Table[] = [
  // Per-checkout settings, one row per key, each value as JSON (#959).
  {
    name: 'settings',
    ddl: 'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)',
    glob: '.twilightfactory/state.json',
    onFile: file => {
      const rows: Row[] = [];
      const parsed = readJson(file);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return rows;
      }
      for (const [key, value] of Object.entries(parsed)) {
        rows.push({ key, value: JSON.stringify(value) });
      }
      return rows;
    },
  },
  // A copy of the repository's rulesets, .twilightfactory/rulesets.json, as GitHub's detail read gives each (#3398). The
  // train tick reads main's from it. `conditions`, `bypass_actors` and `rules` are JSON.
  {
    name: 'rulesets',
    ddl: 'CREATE TABLE rulesets (id INTEGER, name TEXT, target TEXT, source_type TEXT, enforcement TEXT, conditions TEXT, bypass_actors TEXT, rules TEXT)',
    glob: '.twilightfactory/rulesets.json',
    onFile: file => {
      const rows: Row[] = [];
      const parsed = readJson(file);
      if (parsed === undefined) {
        return rows;
      }
      if (!Array.isArray(parsed)) {
        return rows;
      }
      const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
      for (const ruleset of parsed) {
        if (!Number.isInteger(ruleset?.id)) {
          continue;
        }
        rows.push({
          id: ruleset.id,
          name: text(ruleset.name),
          target: text(ruleset.target),
          source_type: text(ruleset.source_type),
          enforcement: text(ruleset.enforcement),
          conditions: json(ruleset.conditions),
          bypass_actors: json(ruleset.bypass_actors),
          rules: json(ruleset.rules),
        });
      }
      return rows;
    },
  },
  // One row once that copy is on file, so a repository with no rulesets is told apart from a copy not yet made.
  {
    name: 'ruleset_copies',
    ddl: 'CREATE TABLE ruleset_copies (count INTEGER)',
    glob: '.twilightfactory/rulesets.json',
    onFile: file => {
      const rows: Row[] = [];
      const parsed = readJson(file);
      if (parsed === undefined) {
        return rows;
      }
      if (Array.isArray(parsed)) {
        rows.push({ count: parsed.length });
      }
      return rows;
    },
  },
  // main's head, as the sync last read it.
  {
    name: 'main',
    ddl: 'CREATE TABLE main (branch TEXT, sha TEXT)',
    glob: '.twilightfactory/main.json',
    onFile: file => {
      const rows: Row[] = [];
      const main = readJson(file);
      if (main === undefined) {
        return rows;
      }
      if (typeof main?.sha === 'string') {
        rows.push({ branch: typeof main.branch === 'string' ? main.branch : null, sha: main.sha });
      }
      return rows;
    },
  },
  // What main's head `sha` has gained since the newest release `tag`, as GitHub compares them; `files` is a JSON list.
  {
    name: 'release_since',
    ddl: 'CREATE TABLE release_since (tag TEXT, sha TEXT, commits INTEGER, files TEXT)',
    glob: '.twilightfactory/release-since.json',
    onFile: file => {
      const rows: Row[] = [];
      const since = readJson(file);
      if (typeof since?.tag !== 'string' || typeof since.sha !== 'string') {
        return rows;
      }
      rows.push({ tag: since.tag, sha: since.sha, commits: Number(since.commits), files: JSON.stringify(since.files ?? []) });
      return rows;
    },
  },
  // The sync's progress: `synced_at` is when its first full read ended, null until then. `paused_until` is when GitHub's
  // rate limit resets, null while the sync reads. `failing_since` and `failure` are set while GitHub fails its reads.
  {
    name: 'sync',
    ddl: 'CREATE TABLE sync (cursor TEXT, synced_at TEXT, paused_until TEXT, failing_since TEXT, failure TEXT)',
    glob: '.twilightfactory/sync.json',
    onFile: file => {
      const rows: Row[] = [];
      const sync = readJson(file);
      if (sync === undefined) {
        return rows;
      }
      if (sync && typeof sync === 'object') {
        rows.push({
          cursor: text(sync.cursor),
          synced_at: text(sync.syncedAt),
          paused_until: text(sync.pausedUntil),
          failing_since: text(sync.failing?.since),
          failure: text(sync.failing?.error),
        });
      }
      return rows;
    },
  },
  // Every open pull request's merge state from gh's last poll, .twilightfactory/merge-states.json (#3400). The pull-request
  // and train machines read it: `mergeable` is CONFLICTING for a conflict, `merge_state_status` BLOCKED for a blocked one,
  // each only while `head` is still the pull request's head (#3572). `blocked_since` is set once a blocked one with auto-merge
  // on has passed its required checks (#1274).
  {
    name: 'merge_states',
    ddl: 'CREATE TABLE merge_states (number INTEGER PRIMARY KEY, head TEXT, mergeable TEXT, merge_state_status TEXT, blocked_since TEXT)',
    glob: '.twilightfactory/merge-states.json',
    onFile: file => {
      const rows: Row[] = [];
      const read = readJson(file);
      if (read === undefined) {
        return rows;
      }
      if (!Array.isArray(read?.pullRequests)) {
        return rows;
      }
      for (const pr of read.pullRequests) {
        if (!Number.isInteger(pr?.number)) {
          continue;
        }
        rows.push({
          number: pr.number,
          head: text(pr.head),
          mergeable: text(pr.mergeable),
          merge_state_status: text(pr.mergeStateStatus),
          blocked_since: text(pr.blockedSince),
        });
      }
      return rows;
    },
  },
  // One row once gh has read the merge states, so a machine can tell an empty list from none read yet.
  {
    name: 'merge_state_reads',
    ddl: 'CREATE TABLE merge_state_reads (file TEXT PRIMARY KEY, read_at TEXT)',
    glob: '.twilightfactory/merge-states.json',
    onFile: file => {
      const rows: Row[] = [];
      const read = readJson(file);
      if (read === undefined) {
        return rows;
      }
      if (!Array.isArray(read?.pullRequests)) {
        return rows;
      }
      rows.push({ file: 'merge-states.json', read_at: typeof read.readAt === 'string' ? read.readAt : null });
      return rows;
    },
  },
];
