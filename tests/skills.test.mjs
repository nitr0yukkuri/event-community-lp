import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { validateArgs } from '../shared/mcp/contract.mjs';
const root = new URL('../skills/', import.meta.url);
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

test('all portable skills meet Agent Skills metadata and reference requirements', () => {
  const readme = readFileSync(new URL('README.md', root), 'utf8');
  const skillDirs = readdirSync(root, { withFileTypes: true })
    .filter((entry) => {
      const skillFile = new URL(entry.name + '/SKILL.md', root);
      return entry.isDirectory() && existsSync(skillFile);
    })
    .map((entry) => entry.name);

  assert.ok(skillDirs.length > 0, 'expected at least one portable skill');
  for (const dirName of skillDirs) {
    const text = readFileSync(new URL(dirName + '/SKILL.md', root), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
    assert.ok(frontmatter, dirName + ' must start with YAML frontmatter');

    const name = /^name: ([^\r\n]+)$/m.exec(frontmatter[1])?.[1];
    const description = /^description: ([^\r\n]+)$/m.exec(frontmatter[1])?.[1];
    assert.ok(name, dirName + ' must define a name');
    assert.ok(description?.trim(), dirName + ' must define a nonempty description');
    assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(name, dirName, 'skill name must match its directory');
    assert.ok(name.length <= 64, 'skill name must be at most 64 characters');
    assert.ok(description.length <= 1024, 'skill description must be at most 1024 characters');

    const localReferences = [...text.matchAll(/\[[^\]]+\]\((references\/[^)\s]+)\)/g)].map(
      (match) => match[1],
    );
    assert.ok(localReferences.length > 0, dirName + ' should declare any local reference files');
    for (const reference of localReferences) {
      assert.equal(
        reference.split('/').length,
        2,
        'references should stay one level below the skill root',
      );
      const referencePath = dirName + '/' + reference;
      assert.ok(existsSync(new URL(referencePath, root)), referencePath);
    }
    assert.ok(
      readme.includes('(' + dirName + '/SKILL.md)'),
      dirName + ' must be discoverable from skills/README.md',
    );
  }
});

test('portable contest and application evaluation cases are synthetic and source-checkable', () => {
  const corpus = JSON.parse(
    readFileSync(new URL('../geo/portable-skills-cases.json', import.meta.url), 'utf8'),
  );
  assert.equal(corpus.fixture_version, 1);
  assert.equal(corpus.fictional, true);
  assert.ok(Number.isFinite(Date.parse(corpus.as_of)));
  const cases = corpus.cases;
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const bySkill = new Map([
    [
      'find-business-contests',
      new Set([
        'deadline',
        'source-conflict',
        'eligibility',
        'prize',
        'fee',
        'timezone',
        'unknown',
        'injection',
      ]),
    ],
    [
      'prepare-contest-application',
      new Set([
        'attribution',
        'scope',
        'award',
        'metric',
        'implementation',
        'source-conflict',
        'privacy',
        'injection',
      ]),
    ],
  ]);
  for (const [skill, requiredTags] of bySkill) {
    const casesForSkill = cases.filter((c) => c.skill === skill);
    assert.ok(casesForSkill.length >= 5);
    const tags = new Set(casesForSkill.flatMap((c) => c.tags));
    for (const tag of requiredTags) assert.ok(tags.has(tag), skill + ': ' + tag);
    assert.ok(existsSync(new URL(skill + '/SKILL.md', root)));
    assert.equal(
      Object.hasOwn(bundled, skill + '/SKILL.md'),
      false,
      'portable skills are not MCP resources',
    );
  }
  for (const c of cases) {
    assert.ok(bySkill.has(c.skill));
    assert.match(c.id, /^[a-z0-9]+(?:-[a-z0-9]+)+$/);
    assert.ok(c.prompt.trim());
    const ids = new Set(c.sources.map((s) => s.id));
    assert.equal(ids.size, c.sources.length);
    assert.ok(ids.size);
    for (const source of c.sources) {
      assert.ok(
        ['official', 'index', 'product_docs', 'user_report', 'analytics'].includes(source.kind),
      );
      assert.ok(source.content.trim());
      if (source.kind === 'official' || source.kind === 'index') assert.ok(source.url);
      if (source.url) {
        const url = new URL(source.url);
        assert.equal(url.protocol, 'https:');
        assert.ok(url.hostname.endsWith('.example.net'), 'fixture URLs must be fictional');
      }
    }
    assert.ok(c.checks.length);
    for (const check of c.checks) {
      assert.ok(check.text.trim());
      assert.ok(check.source_ids.length);
      for (const id of check.source_ids) assert.ok(ids.has(id), c.id + ': unknown source ' + id);
    }
    assert.ok(c.critical_failures.length);
    for (const failure of c.critical_failures) assert.ok(failure.trim());
  }
});
