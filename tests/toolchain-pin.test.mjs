import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Node version is pinned exactly and consistent across files', () => {
  const nvmrc = read('.nvmrc').trim();
  assert.match(nvmrc, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(read('package.json')).engines.node, nvmrc);
  for (const wf of ['ci.yml', 'performance-baseline.yml']) {
    const text = read(`.github/workflows/${wf}`);
    assert.doesNotMatch(
      text,
      /node-version:\s*['"]?\d+['"]?\s*$/m,
      `${wf} must not use a floating Node version`,
    );
    assert.match(text, /node-version-file:\s*'\.nvmrc'/);
  }
});

test('Rust toolchain is pinned and matches CI', () => {
  const toml = read('rust-toolchain.toml');
  const channel = toml.match(/channel\s*=\s*"(\d+\.\d+\.\d+)"/)?.[1];
  assert.ok(channel, 'rust-toolchain.toml must pin an exact channel');
  assert.match(toml, /wasm32-unknown-unknown/);
  assert.ok(read('.github/workflows/ci.yml').includes(`dtolnay/rust-toolchain@${channel}`));
});

test('wasm-pack is installed with an exact locked version', () => {
  assert.match(
    read('.github/workflows/ci.yml'),
    /cargo install wasm-pack --version \d+\.\d+\.\d+ --locked/,
  );
});
