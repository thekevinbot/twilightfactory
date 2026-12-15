import { type Row, type Table, readJson, text } from './table.js';

export const TRAINS: Table[] = [
  // Each train build tf pushed, .twilightfactory/trains/<sha>.json, written once (#2720). No machine reads it: only the
  // system tab, for each train's lineage. A culprit hold reuses its failed head, so rows key on sha and branch.
  // `reconstructed` is 1 for a build tf didn't record, rebuilt later from its synced runs and git (#2739).
  {
    name: 'trains',
    ddl: 'CREATE TABLE trains (sha TEXT, branch TEXT, pull_request INTEGER, kind TEXT, trigger TEXT, parent_sha TEXT, parent_run INTEGER, parent_pull_request INTEGER, beside INTEGER, base TEXT, built_at TEXT, reconstructed INTEGER, PRIMARY KEY (sha, branch))',
    glob: '.twilightfactory/trains/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const train = readJson(file);
      if (train === undefined) {
        return rows;
      }
      if (typeof train?.sha !== 'string' || typeof train.branch !== 'string') {
        return rows;
      }
      const number = (value: unknown) => (Number.isInteger(value) ? value : null);
      rows.push({
        sha: train.sha,
        branch: train.branch,
        pull_request: number(train.pull_request),
        kind: text(train.kind),
        trigger: text(train.trigger),
        parent_sha: text(train.parent_sha),
        parent_run: number(train.parent_run),
        parent_pull_request: number(train.parent_pull_request),
        beside: number(train.beside),
        base: text(train.base),
        built_at: text(train.built_at),
        reconstructed: train.reconstructed === true ? 1 : 0,
      });
      return rows;
    },
  },
  // The pull requests each of those builds merged, with the head it merged.
  {
    name: 'train_members',
    ddl: 'CREATE TABLE train_members (sha TEXT, branch TEXT, pull_request INTEGER, head TEXT, PRIMARY KEY (sha, branch, pull_request))',
    glob: '.twilightfactory/trains/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const train = readJson(file);
      if (train === undefined) {
        return rows;
      }
      if (typeof train?.sha !== 'string' || typeof train.branch !== 'string' || !Array.isArray(train.members)) {
        return rows;
      }
      for (const member of train.members) {
        if (!Number.isInteger(member?.pull_request)) {
          continue;
        }
        rows.push({ sha: train.sha, branch: train.branch, pull_request: member.pull_request, head: typeof member.head === 'string' ? member.head : null });
      }
      return rows;
    },
  },
  // The pull requests a build asked for and couldn't merge, with why.
  {
    name: 'train_left_out',
    ddl: 'CREATE TABLE train_left_out (sha TEXT, branch TEXT, pull_request INTEGER, head TEXT, why TEXT, PRIMARY KEY (sha, branch, pull_request))',
    glob: '.twilightfactory/trains/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const train = readJson(file);
      if (train === undefined) {
        return rows;
      }
      if (typeof train?.sha !== 'string' || typeof train.branch !== 'string' || !Array.isArray(train.left_out)) {
        return rows;
      }
      for (const left of train.left_out) {
        if (!Number.isInteger(left?.pull_request)) {
          continue;
        }
        rows.push({ sha: train.sha, branch: train.branch, pull_request: left.pull_request, head: text(left.head), why: text(left.why) });
      }
      return rows;
    },
  },
];
