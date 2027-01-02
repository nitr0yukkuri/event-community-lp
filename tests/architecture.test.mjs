import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { categoryRoutes } from '../shared/site/routes.mjs';

// Architecture fitness functions: the rules in docs/architecture.md, enforced as tests.
const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const SKIP = new Set([
  'node_modules',
  'dist',
  '.git',
  '.astro',
  'public',
  'test-results',
  '.wrangler',
]);
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(mjs|js|ts|astro)$/.test(name) ? [path] : [];
  });
const rel = (p) => relative(root, p).replace(/\\/g, '/');
const files = walk(root).map(rel);
const importsOf = (file) => {
  const text = readFileSync(join(root, file), 'utf8');
  const specs = [
    ...text.matchAll(/(?:import|export)[^'"`;]*?from\s*['"](\.[^'"]+)['"]/g),
    ...text.matchAll(/import\(\s*['"](\.[^'"]+)['"]\s*\)/g),
    ...text.matchAll(/(?:^|\n)\s*import\s+['"](\.[^'"]+)['"]/g),
  ];
  return specs.map((m) => rel(resolve(root, dirname(file), m[1])));
};
const graph = Object.fromEntries(files.map((f) => [f, importsOf(f)]));

test('shared modules never import from workers, Pages Functions or Astro pages', () => {
  const offenders = [];
  for (const [file, deps] of Object.entries(graph))
    if (file.startsWith('shared/'))
      for (const dep of deps)
        if (/^(workers|functions|src)\//.test(dep)) offenders.push(`${file} -> ${dep}`);
  assert.deepEqual(offenders, []);
});

test('workers depend on each other only through the documented web -> site adapter', () => {
  const allowed = new Set(['workers/web/index.mjs -> workers/site/index.mjs']);
  const offenders = [];
  for (const [file, deps] of Object.entries(graph))
    if (file.startsWith('workers/'))
      for (const dep of deps) {
        const own = file.split('/').slice(0, 2).join('/');
        if (
          dep.startsWith('workers/') &&
          !dep.startsWith(own + '/') &&
          !allowed.has(`${file} -> ${dep}`)
        )
          offenders.push(`${file} -> ${dep}`);
      }
  assert.deepEqual(offenders, []);
});

test('public adapters use the fixed public catalog port rather than editorial repository', () => {
  const publicAdapter =
    /^(?:shared\/(?:site|mcp|search)\/|workers\/(?:site|web|mcp)\/|functions\/|src\/)/;
  const offenders = [];
  for (const [file, deps] of Object.entries(graph))
    if (publicAdapter.test(file) || file === 'workers/publisher/member-catalog.mjs')
      for (const dep of deps)
        if (dep === 'shared/catalog/repository.mjs') offenders.push(`${file} -> ${dep}`);
  assert.deepEqual(offenders, []);
});

test('feed handlers do not import the catalog page router', () => {
  assert.ok(
    graph['shared/site/catalog-feeds.mjs'].every((d) => !/catalog-web|site\/catalog\//.test(d)),
  );
});

test('the source tree has no import cycles', () => {
  const state = {};
  const cycles = [];
  const visit = (node, stack) => {
    state[node] = 1;
    for (const dep of graph[node] ?? []) {
      if (!(dep in graph)) continue;
      if (state[dep] === 1)
        cycles.push([...stack.slice(stack.indexOf(dep)), node, dep].join(' > '));
      else if (!state[dep]) visit(dep, [...stack, node]);
    }
    state[node] = 2;
  };
  for (const f of files) if (!state[f]) visit(f, []);
  assert.deepEqual(cycles, []);
});

const matches = (pattern, path) =>
  pattern.endsWith('/*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path;

test('Wrangler asset routing sends every category path to the Worker first', () => {
  for (const file of [
    'wrangler.jsonc',
    'workers/site/wrangler.example.jsonc',
    'workers/web/wrangler.example.jsonc',
  ]) {
    const text = readFileSync(join(root, file), 'utf8');
    const block = text.match(/"run_worker_first"\s*:\s*\[([^\]]*)\]/s)?.[1];
    assert.ok(block, `${file}: run_worker_first missing`);
    const patterns = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    for (const category of Object.keys(categoryRoutes)) {
      const bare = category.replace(/\/$/, '');
      assert.ok(
        patterns.some((p) => matches(p, bare)),
        `${file}: ${bare} is not routed to the Worker first`,
      );
      assert.ok(
        patterns.some((p) => matches(p, bare + '/x')),
        `${file}: ${bare}/* is not routed to the Worker first`,
      );
    }
  }
});

test('migrations are numbered without gaps or duplicates', () => {
  const names = readdirSync(join(root, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  names.forEach((name, i) =>
    assert.equal(name.slice(0, 4), String(i + 1).padStart(4, '0'), `migration ${i + 1}: ${name}`),
  );
});
