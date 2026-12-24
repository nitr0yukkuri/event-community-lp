import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { validateArgs } from '../shared/mcp/contract.mjs';
const root = new URL('../skills/', import.meta.url);

test('all portable skills meet metadata requirements and resolve their references', () => {
  const dirs = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  assert.ok(dirs.length >= 4);
  const readme = readFileSync(new URL('README.md', root), 'utf8');

  for (const { name } of dirs) {
    const text = readFileSync(new URL(name + '/SKILL.md', root), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    assert.ok(frontmatter, name + ' has YAML frontmatter');

    const skillName = /^name:\s*(.+?)\s*$/m.exec(frontmatter[1])?.[1];
    const description = /^description:\s*(.+)$/m.exec(frontmatter[1])?.[1];
    assert.equal(skillName, name);
    assert.match(skillName, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok([...skillName].length <= 64);
    assert.ok(description && [...description].length <= 1024);

    const references = [...text.matchAll(/\]\((references\/[^)\s]+)\)/g)].map(
      ([, reference]) => reference,
    );
    assert.ok(references.length > 0, name + ' links to a local reference');
    for (const reference of references) {
      assert.match(reference, /^references\/[^/]+$/);
      assert.ok(readFileSync(new URL(name + '/' + reference, root), 'utf8').trim());
    }
    assert.ok(readme.includes('(' + name + '/SKILL.md'));
  }
});

test('all four MCP-bundled skills have valid names, frontmatter and bundled references', () => {
  const skillDirs = Object.keys(bundled)
    .filter((path) => path.endsWith('/SKILL.md'))
    .map((path) => path.split('/')[0]);
  assert.equal(skillDirs.length, 4);
  let reference;
  for (const name of skillDirs) {
    const text = readFileSync(new URL(name + '/SKILL.md', root), 'utf8');
    const m =
      /^---\nname: ([a-z0-9]+(?:-[a-z0-9]+)*)\ndescription: ([^\n]+)\nmetadata:\n {2}version: "[0-9]+\.[0-9]+\.[0-9]+"\n---\n/.exec(
        text,
      );
    assert.ok(m);
    assert.equal(m[1], name);
    assert.ok(m[1].length <= 64 && m[2].length <= 1024);
    assert.ok(text.includes('references/search-contract.md'));
    const ref = readFileSync(new URL(name + '/references/search-contract.md', root), 'utf8');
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
