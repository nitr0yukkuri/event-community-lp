import { readFileSync, writeFileSync } from 'node:fs';
const names = [
  'find-tech-events',
  'find-student-scholarships',
  'find-hackathons',
  'find-conference-opportunities',
];
const files = Object.fromEntries(
  names.flatMap((n) =>
    ['SKILL.md', 'references/search-contract.md'].map((p) => [
      n + '/' + p,
      readFileSync(new URL('../skills/' + n + '/' + p, import.meta.url), 'utf8'),
    ]),
  ),
);
const output =
  '// Generated from the explicit allowlist in scripts/bundle-skills.mjs; no runtime file access.\nexport default Object.freeze(' +
  JSON.stringify(files, null, 2) +
  ');\n';
const target = new URL('../shared/mcp/skill-files.mjs', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== output) throw Error('Skill bundle differs from source');
} else writeFileSync(target, output);
