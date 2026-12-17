import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphicsChecksNeeded } from '../scripts/graphics-ci-needed.mjs';
const base = 'a'.repeat(40),
  head = 'b'.repeat(40);
const compare = (paths) => ({
  event: 'pull_request',
  base,
  head,
  git: (args) =>
    args[0] === 'merge-base' ? { status: 0 } : { status: 0, stdout: paths.join('\0') + '\0' },
});

test('graphics CI runs for its source, artifacts, toolchain, and validation setup', () => {
  for (const path of [
    'graphics',
    'public/wasm',
    '.cargo',
    'Cargo.toml',
    'Cargo.lock',
    '.gitattributes',
    'graphics/src/web.rs',
    'graphics/Cargo.lock',
    'public/wasm/graphics_bg.wasm',
    '.cargo/config.toml',
    'rust-toolchain.toml',
    'package.json',
    'package-lock.json',
    '.github/workflows/ci.yml',
    'scripts/graphics-ci-needed.mjs',
  ])
    assert.equal(graphicsChecksNeeded(compare([path])), true, path);
});
test('unrelated PRs skip only graphics validation; main and manual runs retain it', () => {
  assert.equal(
    graphicsChecksNeeded(compare(['shared/search/intent.mjs', 'tests/catalog.test.mjs'])),
    false,
  );
  assert.equal(graphicsChecksNeeded(compare([])), false);
  assert.equal(graphicsChecksNeeded({ event: 'push' }), true);
  assert.equal(graphicsChecksNeeded({ event: 'workflow_dispatch' }), true);
});
test('invalid or unavailable comparisons never skip graphics checks', () => {
  assert.equal(graphicsChecksNeeded({ event: 'pull_request' }), true);
  assert.equal(
    graphicsChecksNeeded({ event: 'pull_request', base, head, git: () => ({ status: 1 }) }),
    true,
  );
  assert.equal(
    graphicsChecksNeeded({
      event: 'pull_request',
      base,
      head,
      git: (args) => (args[0] === 'merge-base' ? { status: 0 } : { status: 128, stdout: '' }),
    }),
    true,
  );
  assert.equal(
    graphicsChecksNeeded({
      event: 'pull_request',
      base,
      head,
      git: () => ({ error: new Error('git unavailable'), status: null }),
    }),
    true,
  );
});

test('real git comparison detects graphics additions and renames', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join, resolve, sep, basename } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'graphics-ci-check-'));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'CI Test');
    git('config', 'commit.gpgsign', 'false');
    mkdirSync(join(dir, 'empty-hooks'));
    git('config', 'core.hooksPath', join(dir, 'empty-hooks'));
    writeFileSync(join(dir, 'readme.txt'), 'base\n');
    git('add', 'readme.txt');
    git('commit', '-qm', 'base');
    const first = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, 'readme.txt'), 'updated\n');
    git('add', 'readme.txt');
    git('commit', '-qm', 'unrelated');
    const second = git('rev-parse', 'HEAD');
    const decide = (base, head) =>
      graphicsChecksNeeded({
        event: 'pull_request',
        base,
        head,
        git: (args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }),
      });
    assert.equal(decide(first, second), false);
    const output = join(dir, 'workflow-output');
    const cli = (await import('node:url')).fileURLToPath(
      new URL('../scripts/graphics-ci-needed.mjs', import.meta.url),
    );
    execFileSync(process.execPath, [cli], {
      cwd: dir,
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'pull_request',
        PR_BASE_SHA: first,
        GITHUB_SHA: second,
        GITHUB_OUTPUT: output,
      },
    });
    assert.equal(readFileSync(output, 'utf8'), 'run=false\n');
    mkdirSync(join(dir, 'graphics'));
    writeFileSync(join(dir, 'graphics', 'test.rs'), 'test\n');
    git('add', 'graphics');
    git('commit', '-qm', 'graphics');
    const third = git('rev-parse', 'HEAD');
    assert.equal(decide(second, third), true);
    git('mv', 'graphics/test.rs', 'moved.rs');
    git('commit', '-qm', 'move');
    assert.equal(decide(third, git('rev-parse', 'HEAD')), true);
  } finally {
    const target = resolve(dir),
      root = resolve(tmpdir());
    assert.ok(target.startsWith(root + sep) && basename(target).startsWith('graphics-ci-check-'));
    rmSync(target, { recursive: true, force: true });
  }
});
