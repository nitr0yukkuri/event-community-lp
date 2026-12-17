import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// A missing, invalid or unverifiable comparison always runs the graphics checks.
export function graphicsChecksNeeded({
  event,
  base,
  head,
  git = (args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }),
}) {
  if (event !== 'pull_request') return true;
  if (!/^[0-9a-f]{40,64}$/i.test(base ?? '') || !/^[0-9a-f]{40,64}$/i.test(head ?? '')) return true;
  const ancestor = git(['merge-base', '--is-ancestor', base, head]);
  if (ancestor.error || ancestor.status !== 0) return true;
  const diff = git(['diff', '--name-only', '--no-renames', '-z', base, head, '--']);
  if (diff.error || diff.status !== 0 || typeof diff.stdout !== 'string') return true;
  const exact = new Set([
    'graphics',
    'public/wasm',
    '.cargo',
    'Cargo.toml',
    'Cargo.lock',
    '.gitattributes',
    'package.json',
    'package-lock.json',
    'rust-toolchain',
    'rust-toolchain.toml',
    '.github/workflows/ci.yml',
    'scripts/graphics-ci-needed.mjs',
  ]);
  return diff.stdout
    .split('\0')
    .filter(Boolean)
    .some(
      (path) =>
        exact.has(path) ||
        path.startsWith('graphics/') ||
        path.startsWith('public/wasm/') ||
        path.startsWith('.cargo/'),
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = graphicsChecksNeeded({
    event: process.env.GITHUB_EVENT_NAME,
    base: process.env.PR_BASE_SHA,
    head: process.env.GITHUB_SHA,
  });
  if (!process.env.GITHUB_OUTPUT) throw Error('GITHUB_OUTPUT is required');
  appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
  console.log(
    run
      ? 'Graphics validation required'
      : 'No graphics-related files changed; site checks still run.',
  );
}
