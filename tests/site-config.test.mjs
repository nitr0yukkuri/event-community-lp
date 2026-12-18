import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_DISCORD_INVITE_CODE, siteConfigFromEnv } from '../shared/site/seo.mjs';
import { siteConfigForRequest } from '../shared/site/runtime-config.mjs';

const prod = {
  PUBLIC_SITE_URL: 'https://community.example.net/',
  PUBLIC_INDEXABLE: 'true',
  PUBLIC_DISCORD_INVITE_CODE: 'invite-1',
};
const request = (origin) => new Request(origin + '/events/');

test('build-time and runtime resolve the same site configuration', () => {
  const build = siteConfigFromEnv(prod);
  const runtime = siteConfigForRequest(
    { ...prod, CATALOG_ENABLED: 'true' },
    request('https://community.example.net'),
  );
  for (const key of ['url', 'indexable', 'guidesIndexable', 'inviteCode', 'invite'])
    assert.equal(runtime[key], build[key], key);
  assert.equal(runtime.enabled, true);
});

test('guide indexing needs its own flag and a valid production configuration', () => {
  assert.equal(siteConfigFromEnv(prod).guidesIndexable, false);
  assert.equal(
    siteConfigFromEnv({ ...prod, PUBLIC_GUIDES_INDEXABLE: 'true' }).guidesIndexable,
    true,
  );
  assert.equal(
    siteConfigFromEnv({ ...prod, PUBLIC_INDEXABLE: 'false', PUBLIC_GUIDES_INDEXABLE: 'true' })
      .guidesIndexable,
    false,
  );
});

test('runtime indexing additionally requires the catalog flag and the canonical origin', () => {
  const env = { ...prod, CATALOG_ENABLED: 'true' };
  assert.equal(siteConfigForRequest(env, request('https://community.example.net')).indexable, true);
  assert.equal(siteConfigForRequest(env, request('https://preview.example.net')).indexable, false);
  assert.equal(
    siteConfigForRequest(
      { ...env, CATALOG_ENABLED: 'false' },
      request('https://community.example.net'),
    ).indexable,
    false,
  );
});

test('the built-in invitation is a default, except where a stricter gate is requested', () => {
  const noInvite = { PUBLIC_SITE_URL: prod.PUBLIC_SITE_URL, PUBLIC_INDEXABLE: 'true' };
  const withDefault = siteConfigFromEnv(noInvite);
  assert.equal(withDefault.inviteCode, DEFAULT_DISCORD_INVITE_CODE);
  assert.equal(withDefault.indexable, true);
  const strict = siteConfigFromEnv(noInvite, { defaultInvite: false });
  assert.equal(strict.inviteCode, undefined);
  assert.equal(strict.invite, null);
  assert.equal(strict.indexable, false);
  assert.equal(siteConfigFromEnv({ ...noInvite, PUBLIC_DISCORD_INVITE_CODE: '' }).indexable, false);
});

test('only seo.mjs reads the indexing and invitation variables', () => {
  const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const skip = new Set(['node_modules', 'dist', '.git', '.astro', 'public', '.wrangler', 'tests']);
  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      if (skip.has(name)) return [];
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return walk(path);
      return /\.(mjs|js|ts|astro)$/.test(name) ? [path] : [];
    });
  const names =
    /(?:env|import\.meta\.env)\.PUBLIC_(?:SITE_URL|INDEXABLE|GUIDES_INDEXABLE|DISCORD_INVITE_CODE)\b/;
  const readers = [];
  for (const file of walk(root)) {
    const rel = file.replace(/\\/g, '/').slice(root.replace(/\\/g, '/').length).replace(/^\//, '');
    if (rel === 'shared/site/seo.mjs' || rel.startsWith('scripts/')) continue;
    if (names.test(readFileSync(file, 'utf8'))) readers.push(rel);
  }
  assert.deepEqual(readers, []);
});
