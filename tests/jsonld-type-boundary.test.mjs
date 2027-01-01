import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCandidates } from '../shared/sources/official.mjs';
import { processOne } from '../shared/discovery/extract.mjs';
import { execute } from '../workers/publisher/index.mjs';
import { InputError } from '../shared/catalog/domain.mjs';
const source = 'https://events.example.net/conference';
const json = '{"@type":"Event","name":"Synthetic","startDate":"2090-01-20T10:00+09:00"}';

test('only a real script type attribute can identify JSON-LD', () => {
  const invalid = [
    `<script data-type="application/ld+json">${json}</script>`,
    `<script title="type='application/ld+json'">${json}</script>`,
    `<script type="text/javascript" data-type="application/ld+json">${json}</script>`,
    `<script type="text/javascript" type="application/ld+json">${json}</script>`,
    `<script type="application/ld+json" type="text/javascript">${json}</script>`,
  ];
  for (const html of invalid) assert.deepEqual(extractCandidates(html, source), [], html);
});

test('standard JSON-LD type attributes remain readable', () => {
  for (const attrs of [
    `type="application/ld+json"`,
    `id="schema" TYPE = 'application/ld+json'`,
    `data-type="ignore" type=application/ld+json`,
    `title="type='text/javascript'" type="application/ld+json"`,
    `data-note=">" type="application/ld+json"`,
  ])
    assert.equal(
      extractCandidates(`<script ${attrs}>${json}</script>`, source)[0]?.name,
      'Synthetic',
      attrs,
    );
});

test('text, comments and inactive templates are not live structured-data scripts', () => {
  const script = `<script type="application/ld+json">${json}</script>`;
  for (const html of [
    `<!-- ${script} -->`,
    `<textarea>${script}</textarea>`,
    `<title>${script}</title>`,
    `<style>${script}</style>`,
    `<template>${script}</template>`,
    `<svg>${script}</svg>`,
    `<div title='${script}'></div>`,
  ])
    assert.deepEqual(extractCandidates(html, source), [], html);
});

test('pathologically complex markup fails closed within a fixed work budget', () => {
  const html = '<div>'.repeat(10001) + `<script type="application/ld+json">${json}</script>`;
  assert.throws(
    () => extractCandidates(html, source),
    (error) => error?.code === 'too_large',
  );
});

test('complex pages are reported for manual review in discovery and publisher', async () => {
  const html = '<div>'.repeat(10001);
  const policy = JSON.stringify([
    { origin: 'https://events.example.net', pathPrefix: '/conference' },
  ]);
  const request = async () => new Response(html, { headers: { 'Content-Type': 'text/html' } });
  let reason;
  const service = {
    claim: async () => ({ canonical_url: source }),
    reserveHost: async () => true,
    fail: async (_job, code) => {
      reason = code;
      return true;
    },
  };
  assert.equal((await processOne(service, { policy, request })).status, 'failed');
  assert.equal(reason, 'too_large');
  const slug = 'event-00000000-0000-4000-8000-000000000000';
  const event = {
    name: 'Synthetic',
    url: source,
    start: '2090-01-20T10:00+09:00',
    category: 'conference',
    format: 'online',
  };
  const db = {
    prepare: (sql) => ({
      bind: () => ({
        first: async () =>
          sql.includes('SELECT 1 AS eligible')
            ? { eligible: 1 }
            : {
                slug,
                state: 'REVIEW',
                head_version: 1,
                published_version: null,
                payload: JSON.stringify(event),
              },
      }),
    }),
  };
  const interaction = { id: '123456789012345678', member: { user: { id: '223456789012345678' } } };
  await assert.rejects(
    execute(
      { name: 'refresh', opts: { id: slug } },
      interaction,
      db,
      { SOURCE_FETCH_ENABLED: 'true', SOURCE_RULES: policy },
      request,
    ),
    (e) => e instanceof InputError && /手動で確認/.test(e.message),
  );
});

test('very long tags fail closed before allocating a large attribute tree', () => {
  const attrs = Array.from({ length: 3000 }, (_, i) => `a${i}="value>still-quoted"`).join(' ');
  const html = `<script ${attrs} type="application/ld+json">${json}</script>`;
  assert.throws(
    () => extractCandidates(html, source),
    (e) => e?.code === 'too_large',
  );
});

test('XHTML is not silently interpreted with HTML parsing rules', async () => {
  const policy = JSON.stringify([
    { origin: 'https://events.example.net', pathPrefix: '/conference' },
  ]);
  const request = async () =>
    new Response(`<html><script type="application/ld+json">${json}</script></html>`, {
      headers: { 'Content-Type': 'application/xhtml+xml' },
    });
  let reason;
  const service = {
    claim: async () => ({ canonical_url: source }),
    reserveHost: async () => true,
    fail: async (_job, code) => {
      reason = code;
      return true;
    },
  };
  assert.equal((await processOne(service, { policy, request })).status, 'failed');
  assert.equal(reason, 'unsupported');
  const slug = 'event-00000000-0000-4000-8000-000000000000';
  const event = {
    name: 'Synthetic',
    url: source,
    start: '2090-01-20T10:00+09:00',
    category: 'conference',
    format: 'online',
  };
  const db = {
    prepare: (sql) => ({
      bind: () => ({
        first: async () =>
          sql.includes('SELECT 1 AS eligible')
            ? { eligible: 1 }
            : {
                slug,
                state: 'REVIEW',
                head_version: 1,
                published_version: null,
                payload: JSON.stringify(event),
              },
      }),
    }),
  };
  const interaction = { id: '123456789012345678', member: { user: { id: '223456789012345678' } } };
  await assert.rejects(
    execute(
      { name: 'refresh', opts: { id: slug } },
      interaction,
      db,
      { SOURCE_FETCH_ENABLED: 'true', SOURCE_RULES: policy },
      request,
    ),
    (e) => e instanceof InputError && /手動で確認/.test(e.message),
  );
});

test('bare less-than signs and many unrelated scripts do not hide structured data', () => {
  const noise = '<p>a < b</p>'.repeat(12000).replace(/<p>a < b<\/p>/g, 'a < b ');
  assert.equal(
    extractCandidates(noise + `<script type="application/ld+json">${json}</script>`, source)[0]
      ?.name,
    'Synthetic',
  );
  const scripts = '<script src="/a.js"></script>'.repeat(40);
  assert.equal(
    extractCandidates(scripts + `<script type="application/ld+json">${json}</script>`, source)[0]
      ?.name,
    'Synthetic',
  );
});
