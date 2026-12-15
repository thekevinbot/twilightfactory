import path from 'node:path';
import { type Row, type Table, readJson, text } from './table.js';

export const STATUSES: Table[] = [
  // The commit statuses tf reads on main, .twilightfactory/statuses/<sha>.json (#3396): main's head and the newest
  // complete run's commit when it failed, from gh's main.statuses and from tf's own marks. The GO reads its `tf/tests`
  // mark here and the fixer its `tf/red-issue` one. `id` is GitHub's, null for a mark GitHub sent none for.
  {
    name: 'commit_statuses',
    ddl: 'CREATE TABLE commit_statuses (sha TEXT, id INTEGER, context TEXT, state TEXT, description TEXT, url TEXT, created_at TEXT)',
    glob: '.twilightfactory/statuses/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const commit = readJson(file);
      if (commit === undefined) {
        return rows;
      }
      if (typeof commit?.sha !== 'string' || !Array.isArray(commit.statuses)) {
        return rows;
      }
      for (const status of commit.statuses) {
        if (typeof status?.context !== 'string') {
          continue;
        }
        rows.push({
          sha: commit.sha,
          id: Number.isInteger(status.id) ? status.id : null,
          context: status.context,
          state: text(status.state),
          description: text(status.description),
          url: text(status.url),
          created_at: text(status.createdAt),
        });
      }
      return rows;
    },
  },
  // One row per commit whose statuses GitHub has listed, so a commit with none is told apart from one not yet read.
  {
    name: 'status_lists',
    ddl: 'CREATE TABLE status_lists (sha TEXT PRIMARY KEY)',
    glob: '.twilightfactory/statuses/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const commit = readJson(file);
      if (commit === undefined) {
        return rows;
      }
      if (typeof commit?.sha === 'string' && Array.isArray(commit.statuses)) {
        rows.push({ sha: commit.sha });
      }
      return rows;
    },
  },
  // The check runs on each running CI run's head commit, .twilightfactory/check-runs/<sha>.json (#3395). The state read
  // sums a running tests run's `tests progress` checks from them; `title` and `summary` are each check's output.
  {
    name: 'check_runs',
    ddl: 'CREATE TABLE check_runs (sha TEXT, id INTEGER, name TEXT, status TEXT, conclusion TEXT, title TEXT, summary TEXT, PRIMARY KEY (sha, id))',
    glob: '.twilightfactory/check-runs/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const commit = readJson(file);
      if (commit === undefined) {
        return rows;
      }
      if (typeof commit?.sha !== 'string' || !Array.isArray(commit.checkRuns)) {
        return rows;
      }
      for (const check of commit.checkRuns) {
        if (!Number.isInteger(check?.id)) {
          continue;
        }
        rows.push({
          sha: commit.sha,
          id: check.id,
          name: text(check.name),
          status: text(check.status),
          conclusion: text(check.conclusion),
          title: text(check.title),
          summary: text(check.summary),
        });
      }
      return rows;
    },
  },
  // A copy of GitHub's newest 100 releases, .twilightfactory/releases/releases.json, replaced whole on each change (#3397).
  // The release check reads the latest from it: the newest that is neither a draft nor a prerelease.
  {
    name: 'releases',
    ddl: 'CREATE TABLE releases (id INTEGER PRIMARY KEY, tag TEXT, name TEXT, target TEXT, url TEXT, draft INTEGER, prerelease INTEGER, created_at TEXT, published_at TEXT)',
    glob: '.twilightfactory/releases/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const releases = readJson(file);
      if (releases === undefined) {
        return rows;
      }
      if (!Array.isArray(releases)) {
        return rows;
      }
      for (const release of releases) {
        if (!Number.isInteger(release?.id) || typeof release.tag !== 'string') {
          continue;
        }
        rows.push({
          id: release.id,
          tag: release.tag,
          name: text(release.name),
          target: text(release.target),
          url: text(release.url),
          draft: release.draft === true ? 1 : 0,
          prerelease: release.prerelease === true ? 1 : 0,
          created_at: text(release.createdAt),
          published_at: text(release.publishedAt),
        });
      }
      return rows;
    },
  },
  // One row once the loop has copied the releases, so a repository with none reads apart from a copy not made yet.
  {
    name: 'releases_copied',
    ddl: 'CREATE TABLE releases_copied (file TEXT PRIMARY KEY, count INTEGER)',
    glob: '.twilightfactory/releases/*.json',
    onFile: file => {
      const rows: Row[] = [];
      const releases = readJson(file);
      if (releases === undefined) {
        return rows;
      }
      if (!Array.isArray(releases)) {
        return rows;
      }
      rows.push({ file: path.basename(file), count: releases.length });
      return rows;
    },
  },
];
