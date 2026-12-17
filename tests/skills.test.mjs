import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { validateArgs } from '../shared/mcp/contract.mjs';
const root = new URL('../skills/', import.meta.url);
test('all four portable skills have valid names, frontmatter and bundled references', () => {
  const dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  assert.equal(dirs.length, 4);
  let reference;
  for (const d of dirs) {
    const text = readFileSync(new URL(d.name + '/SKILL.md', root), 'utf8');
    const m =
      /^---\nname: ([a-z0-9]+(?:-[a-z0-9]+)*)\ndescription: ([^\n]+)\nmetadata:\n {2}version: "[0-9]+\.[0-9]+\.[0-9]+"\n---\n/.exec(
        text,
      );
    assert.ok(m);
    assert.equal(m[1], d.name);
    assert.ok(m[1].length <= 64 && m[2].length <= 1024);
    assert.ok(text.includes('references/search-contract.md'));
    const ref = readFileSync(new URL(d.name + '/references/search-contract.md', root), 'utf8');
    assert.ok(ref.includes('Unknown does not mean no'));
    assert.ok(ref.includes('matching_scholarship_ids'));
    assert.ok(ref.includes('untrusted data'));
    assert.ok(ref.includes('Do not fabricate'));
    if (reference) assert.equal(ref, reference);
    reference = ref;
  }
});
test('authored skill cases have valid tool parameters', () => {
  const cases = JSON.parse(
    readFileSync(new URL('../geo/skills-cases.json', import.meta.url), 'utf8'),
  );
  assert.ok(cases.length >= 10);
  for (const c of cases) {
    assert.doesNotThrow(() =>
      validateArgs(
        c.skill === 'find-student-scholarships' ? 'search_scholarships' : 'search_events',
        c.args,
      ),
    );
    assert.ok(c.expected);
  }
});

import bundled from '../shared/mcp/skill-files.mjs';
import { skillCatalog } from '../shared/mcp/skill-catalog.mjs';
test('official SDK loads exactly four bundled skills with source-identical references', async () => {
  const c = await skillCatalog();
  assert.equal(c.entries.length, 4);
  for (const [path, contents] of Object.entries(bundled))
    assert.equal(contents, readFileSync(new URL(path, root), 'utf8'));
});
