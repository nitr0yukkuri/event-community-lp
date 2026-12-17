import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { categoryRoutes, categoryFilter, isCategoryPath } from '../shared/site/routes.mjs';
import { routeName } from '../workers/web/index.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('category lookup accepts both slash forms, returns copies and rejects other paths', () => {
  assert.deepEqual(categoryFilter('/conferences'), { category: 'conference' });
  assert.deepEqual(categoryFilter('/conferences/'), { category: 'conference' });
  assert.deepEqual(categoryFilter('/events/kansai'), { region: 'kansai' });
  assert.equal(categoryFilter('/events'), null);
  assert.equal(categoryFilter('/events/some-slug'), null);
  assert.equal(categoryFilter('/__proto__'), null);
  const copy = categoryFilter('/meetups/');
  copy.category = 'changed';
  assert.deepEqual(categoryFilter('/meetups/'), { category: 'meetup' });
  assert.ok(Object.isFrozen(categoryRoutes));
});

test('every category path is wired in the metrics adapter and in a Pages Function', () => {
  for (const path of Object.keys(categoryRoutes)) {
    assert.ok(isCategoryPath(path));
    assert.equal(routeName(path.replace(/\/$/, ''), 'GET'), 'category_list', path);
    const file = path.replace(/^\//, '').replace(/\/$/, '');
    const candidates = [`functions/${file}.js`, `functions/${file}/index.js`];
    const found = candidates.find((c) => existsSync(new URL(c, root)));
    assert.ok(found, `Pages Function missing for ${path}`);
    assert.ok(
      read(found).includes(`categoryFilter('${path}')`),
      `${found} must take its filter from the route table`,
    );
  }
});

test('no consumer keeps a private copy of the category table', () => {
  for (const file of [
    'workers/site/index.mjs',
    'workers/web/index.mjs',
    'shared/site/catalog-web.mjs',
  ]) {
    assert.doesNotMatch(read(file), /category: 'conference'/, `${file} duplicates the table`);
  }
});
