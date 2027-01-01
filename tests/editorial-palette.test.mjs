import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const home = read('../src/styles/home.css');
const catalog = read('../public/catalog.css');
const tabs = read('../public/mobile-tabs.css');
const tokens = (css) =>
  Object.fromEntries(
    [...css.matchAll(/--([a-z-]+):\s*(#[\da-f]{3,6});/gi)].map((m) => [m[1], m[2]]),
  );
const h = tokens(home);
const c = tokens(catalog);

function luminance(hex) {
  const raw = hex.slice(1);
  const rgb = raw.length === 3 ? [...raw].map((ch) => ch + ch).join('') : raw;
  const channels = [0, 2, 4].map((i) => {
    const v = Number.parseInt(rgb.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

const contrast = (a, b) =>
  (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

test('static and Worker-rendered public screens use the same accessible editorial palette', () => {
  for (const key of [
    'ink',
    'muted',
    'accent',
    'accent-dark',
    'paper',
    'white',
    'line',
    'tint',
    'control',
  ]) {
    assert.ok(h[key], 'Missing shared token ' + key);
    assert.equal(c[key], h[key], 'Palette mismatch: ' + key);
  }
  for (const surface of ['paper', 'white', 'tint']) {
    for (const color of ['ink', 'muted', 'accent', 'accent-dark']) {
      assert.ok(contrast(c[color], c[surface]) >= 4.5, color + ' on ' + surface);
    }
  }
  assert.ok(contrast(c.white, c.accent) >= 4.5);
  assert.ok(contrast(c.white, c['accent-dark']) >= 4.5);
  assert.ok(contrast(c.control, c.white) >= 3);
  assert.ok(contrast(c.control, c.paper) >= 3);
  assert.ok(contrast(c.positive, c['positive-bg']) >= 4.5);
  assert.ok(contrast(c.positive, c.paper) >= 4.5);
  assert.match(tabs, /color: var\(--accent, #234bd4\)/);
  assert.match(tabs, /background: var\(--tint, #f3f3f4\)/);
});

test('positive support remains semantic; closed and unknown statuses are neutral', () => {
  assert.match(catalog, /\.registration-status\s*\{\s*color: var\(--muted\)/);
  assert.match(catalog, /\.registration-status\[data-open\]\s*\{\s*color: var\(--positive\)/);
  assert.match(
    catalog,
    /\.support-badge\s*\{[^}]*background: var\(--positive-bg\)[^}]*color: var\(--positive\)/,
  );
  assert.match(
    catalog,
    /\.support-badge\.support-closed\s*\{[^}]*background: var\(--tint\)[^}]*color: var\(--muted\)/,
  );
  assert.match(catalog, /\.warning\s*\{\s*color: var\(--ink\)/);
});

test('public document and app chrome match the paper color', () => {
  for (const path of [
    '../src/pages/index.astro',
    '../src/pages/404.astro',
    '../src/layouts/GuideLayout.astro',
    '../shared/site/html.mjs',
    '../public/offline.html',
  ]) {
    assert.ok(read(path).includes('name="theme-color" content="' + c.paper + '"'), path);
  }
  const manifest = JSON.parse(read('../public/manifest.webmanifest'));
  assert.equal(manifest.theme_color, c.paper);
  assert.equal(manifest.background_color, c.paper);
});
