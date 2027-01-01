import { grantFixture } from './occurrence-grant.mjs';
// Local-only UI preview with disposable synthetic data; never connects to production.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { catalog } from '../../shared/catalog/repository.mjs';
import { evidenceKeys } from '../../shared/catalog/review.mjs';
import { listPage, detailPage, naturalSearchPage } from '../../shared/site/catalog-web.mjs';
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
for (const file of readdirSync(new URL('../../migrations/', import.meta.url))
  .filter((x) => /^\d+.*\.sql$/.test(x))
  .sort())
  sqlite.exec(readFileSync(new URL('../../migrations/' + file, import.meta.url), 'utf8'));
sqlite.exec(
  "CREATE TEMP TRIGGER fixture_shared AFTER INSERT ON event_revisions BEGIN INSERT OR IGNORE INTO community_shared_urls VALUES(json_extract(NEW.payload,'$.url'),NEW.created_at); END;",
);
const db = {
  prepare(sql) {
    return {
      bind(...args) {
        const statement = sqlite.prepare(sql);
        return {
          first: async () => statement.get(...args) ?? null,
          all: async () => ({ results: statement.all(...args) }),
          run: async () => ({ meta: { changes: statement.run(...args).changes } }),
          runSync: () => ({ meta: { changes: statement.run(...args).changes } }),
        };
      },
    };
  },
  async batch(stmts) {
    sqlite.exec('BEGIN');
    try {
      const result = stmts.map((s) => s.runSync());
      sqlite.exec('COMMIT');
      return result;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  },
  withSession() {
    return db;
  },
};
const c = catalog(db),
  ctx = {
    operationId: '223456789012345678',
    actorId: '123456789012345678',
    capabilities: ['catalog:review', 'catalog:approve'],
  },
  reviewCtx = { ...ctx, operationId: '223456789012345679' };
const event = {
  name: 'テスト用 Go 勉強会',
  url: 'https://events.example.net/test',
  start: '2090-01-20T10:00+09:00',
  end: '2090-01-20T18:00+09:00',
  category: 'meetup',
  format: 'offline',
  location: '大阪府',
  address_region: '大阪府',
  address_country: 'JP',
  tags: ['go'],
  description: '画面確認のための架空イベントです。',
  public_access: 'yes',
  listing_permission: 'yes',
  technical_relevance: 'yes',
  source_checked_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  registration: 'open',
};
const created = await c.add(event, ctx),
  snapshot = (await c.preview(created.slug)).event;
await c.confirmReview(
  created.slug,
  1,
  snapshot,
  reviewCtx,
  Object.fromEntries(
    evidenceKeys(snapshot).map((k) => [
      k,
      { url: snapshot.url, checked_at: snapshot.source_checked_at },
    ]),
  ),
);
await c.action('approve', created.slug, 1, reviewCtx);
await grantFixture(db, created.slug, { ...reviewCtx, operationId: 'ux-grant' });
const origin = 'http://127.0.0.1:4322',
  env = {
    EVENTS_DB: db,
    CATALOG_ENABLED: 'true',
    NATURAL_SEARCH_ENABLED: 'true',
    PUBLIC_SITE_URL: 'https://community.example.net/',
    PUBLIC_INDEXABLE: 'false',
    PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
  };
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === '/catalog.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end(readFileSync(new URL('../../public/catalog.css', import.meta.url)));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      ...(body ? { body } : {}),
    });
    let response;
    if (url.pathname === '/events/ai/') response = await naturalSearchPage(request, env);
    else if (url.pathname === '/events/') response = await listPage(request, env);
    else if (url.pathname === '/events/' + created.slug + '/')
      response = await detailPage(request, env, created.slug);
    else response = new Response('ローカル表示確認用', { status: 404 });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end('preview error');
  }
}).listen(4322, '127.0.0.1', () => console.log('Synthetic preview: ' + origin + '/events/ai/'));
