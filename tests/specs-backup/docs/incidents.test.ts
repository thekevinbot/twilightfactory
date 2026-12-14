/**
 * The incidents page records each failure seen in practice, and the specs that reproduce one point back to it (#1691).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const page = path.join(root, 'packages/docs/incidents.md');

const expected: Record<string, { observed: string; specs: string[]; mentions: string[] }> = {
  '2026-12-07-main-hung-on-first-go': {
    observed: '2026-12-07T16:51:00-05:00',
    specs: ['packages/gh/tests/app.test.ts', 'tests/specs/reliability/run/app-denied.test.ts'],
    mentions: ['#1574', '#1683'],
  },
  '2026-12-08-fix-agent-not-restarted': {
    observed: '2026-12-08T00:48:00-05:00',
    specs: [],
    mentions: ['#1678'],
  },
};

const sections = (markdown: string): Map<string, string> => {
  const found = new Map<string, string>();
  for (const part of markdown.split(/^## /m).slice(1)) {
    const [heading = '', ...body] = part.split('\n');
    found.set(heading.trim(), body.join('\n'));
  }
  return found;
};

/** Each entry gives its id as heading, when it was seen, a plain description, the specs that reproduce it and the issues it led to. */
test('The docs incidents page has an entry per incident: its id, when it was observed, a description and the specs that reproduce it', () => {
  expect(existsSync(page)).toBe(true);
  const entries = sections(readFileSync(page, 'utf8'));
  for (const [id, { observed, specs, mentions }] of Object.entries(expected)) {
    const body = entries.get(id);
    expect(body, id).toBeDefined();
    expect(body, id).toContain(observed);
    for (const text of [...specs, ...mentions]) {
      expect(body, id).toContain(text);
    }
    const description = (body ?? '').split('\n').find(line => /^[A-Z]/.test(line.trim()));
    expect(description, id).toBeDefined();
  }
});
