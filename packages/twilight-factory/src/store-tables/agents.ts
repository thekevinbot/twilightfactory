import path from 'node:path';
import { type Row, type Table, readJson, readToml, text } from './table.js';

export const AGENTS: Table[] = [
  // The agent machine's state file in each worktree: `agent` for an issue's agent, `pr` for a pull request's. `worktree` is
  // its directory under .worktrees/, which is its branch. `refusal` is the mod's last refused start as JSON (#1293).
  // `starting` is the pid of the session asking for the subagent, until it starts or the ask fails (#2283).
  {
    name: 'agents',
    ddl: 'CREATE TABLE agents (worktree TEXT, kind TEXT, state TEXT, pid INTEGER, refusal TEXT, starting INTEGER, PRIMARY KEY (worktree, kind))',
    glob: '.worktrees/*/.state/*/agent.json',
    onFile: file => {
      const rows: Row[] = [];
      const parsed = readJson(file);
      if (parsed === undefined) {
        return rows;
      }
      const dir = path.dirname(file);
      rows.push({
        worktree: path.basename(path.dirname(path.dirname(dir))),
        kind: path.basename(dir) === 'pr' ? 'pr' : 'agent',
        state: typeof parsed?.state === 'string' ? parsed.state : null,
        pid: typeof parsed?.pid === 'number' ? parsed.pid : null,
        refusal: parsed?.refusal ? JSON.stringify(parsed.refusal) : null,
        starting: typeof parsed?.starting === 'number' ? parsed.starting : null,
      });
      return rows;
    },
  },
  // Each scheduled agent's config, agents/<name>/agent.json (#1119): `name` is its folder's, `cron` read in UTC. `label`
  // falls back to the name; `disabled` is 1 for an agent that never runs (#1258). `runs` is how many of main's tests runs
  // tf fetches into its worktree, null for none (#1395). `workflow` is the workflow they come from, null for tests.yml (#1682).
  // `trains` is 1 for an agent whose runs come from train and train-fix-*, not main (#2087). `while_failing` is 1 for an
  // agent that runs while main's tests are failing (#1625). `merged` is 1 for an agent that gets a brief of what merged
  // since its last run, and `model` the model its subagent runs on, null for the default (#1925). `active` is 0 for an agent
  // whose cron starts no run until Kevin turns it on, 1 when unset (#2347). `dispatch` is the inputs, as JSON, of the
  // workflow tf dispatches for an agent instead of a cron, which it then needs none of, and `cron` is '' (#2643).
  {
    name: 'scheduled',
    ddl: 'CREATE TABLE scheduled (name TEXT PRIMARY KEY, cron TEXT, label TEXT, disabled INTEGER, runs INTEGER, workflow TEXT, trains INTEGER, while_failing INTEGER, merged INTEGER, model TEXT, active INTEGER, dispatch TEXT)',
    glob: 'agents/*/agent.json',
    onFile: file => {
      const rows: Row[] = [];
      const parsed = readJson(file);
      if (parsed === undefined) {
        return rows;
      }
      const dispatch = parsed?.dispatch && typeof parsed.dispatch === 'object' && !Array.isArray(parsed.dispatch) ? JSON.stringify(parsed.dispatch) : null;
      if (typeof parsed?.cron !== 'string' && dispatch === null) {
        return rows;
      }
      const name = path.basename(path.dirname(file));
      const label = text(parsed.label) ?? name;
      const runs = Number.isInteger(parsed.runs) && parsed.runs > 0 ? parsed.runs : null;
      const workflow = text(parsed.workflow);
      const model = text(parsed.model);
      rows.push({
        name,
        cron: dispatch === null ? parsed.cron : '',
        label,
        disabled: parsed.disabled === true ? 1 : 0,
        runs,
        workflow,
        trains: parsed.trains === true ? 1 : 0,
        while_failing: parsed.runWhileFailing === true ? 1 : 0,
        merged: parsed.merged === true ? 1 : 0,
        model,
        active: parsed.active === false ? 0 : 1,
        dispatch,
      });
      return rows;
    },
  },
  // One flag per folder, .tf/review/<hash>/comment.toml (#1445), for the review site (#1446).
  // `reviewed_on` is null until marked.
  {
    name: 'review_files',
    ddl: 'CREATE TABLE review_files (hash TEXT PRIMARY KEY, target TEXT, sha TEXT, file TEXT, line INTEGER, level INTEGER, comment TEXT, source TEXT, created TEXT, reviewed_by TEXT, reviewed_on TEXT)',
    glob: '.tf/review/*/comment.toml',
    onFile: file => {
      const rows: Row[] = [];
      const flag = readToml(file);
      if (flag === undefined) {
        return rows;
      }
      if (typeof flag.comment !== 'string' || ![0, 1, 2, 3, 4].includes(flag.level as number)) {
        return rows;
      }
      const reviewed = (flag.reviewed && typeof flag.reviewed === 'object' ? flag.reviewed : {}) as Record<string, unknown>;
      rows.push({
        hash: path.basename(path.dirname(file)),
        target: typeof flag.target === 'string' ? flag.target : null,
        sha: typeof flag.commit === 'string' ? flag.commit : null,
        file: typeof flag.file === 'string' ? flag.file : null,
        line: Number.isInteger(flag.line) ? flag.line : null,
        level: flag.level,
        comment: flag.comment,
        source: typeof flag.source === 'string' ? flag.source : null,
        created: flag.created instanceof Date ? flag.created.toISOString() : null,
        reviewed_by: typeof reviewed.by === 'string' ? reviewed.by : null,
        reviewed_on: reviewed.on instanceof Date ? reviewed.on.toISOString() : null,
      });
      return rows;
    },
  },
  // The images beside each flag's comment.toml.
  {
    name: 'review_images',
    ddl: 'CREATE TABLE review_images (hash TEXT, name TEXT, PRIMARY KEY (hash, name))',
    glob: '.tf/review/*/*',
    onFile: file => {
      const rows: Row[] = [];
      if (!/[.](?:png|jpe?g|gif|webp|svg)$/i.test(file)) {
        return rows;
      }
      rows.push({ hash: path.basename(path.dirname(file)), name: path.basename(file) });
      return rows;
    },
  },
];
