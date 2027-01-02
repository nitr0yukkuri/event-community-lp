import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { handle as handlePublisher } from '../workers/publisher/index.mjs';
import { handleCommunityShare } from '../workers/community-ingress/index.mjs';

const legacyPath = '/internal/discovery/discord-message';
const oldQuotaSql =
  'INSERT INTO discovery_ingest_limits(channel_id,day,urls) VALUES(?,?,1) ON CONFLICT(channel_id) DO UPDATE SET day=excluded.day,urls=CASE WHEN discovery_ingest_limits.day=excluded.day THEN discovery_ingest_limits.urls+1 ELSE 1 END WHERE discovery_ingest_limits.day<>excluded.day OR discovery_ingest_limits.urls<? RETURNING urls';
const rootSchema = () => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations')
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort())
    db.exec(readFileSync('migrations/' + file, 'utf8'));
  return db;
};
const synthetic = {
  guild_id: '123456789012345678',
  channel_id: '123456789012345679',
  url: 'https://connpass.com/event/123/',
};
const newToken = 'n'.repeat(43);
const oldToken = 'o'.repeat(43);
const origin = 'https://isolated-ingress.example.net';
const post = (url, body, token = newToken) =>
  new Request(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('legacy quota SQL cannot enqueue into the canonical database; new Publisher has no legacy ingress route', async () => {
  const legacy = new DatabaseSync(':memory:');
  const root = rootSchema();
  try {
    // Synthetic schema representing the legacy handler dependency. No real rows.
    legacy.exec(
      'CREATE TABLE discovery_ingest_limits(channel_id TEXT PRIMARY KEY, day TEXT NOT NULL, urls INTEGER NOT NULL)',
    );
    assert.equal(legacy.prepare(oldQuotaSql).get(synthetic.channel_id, '2027-01-01', 100).urls, 1);
    assert.throws(() => root.prepare(oldQuotaSql), /no such table: discovery_ingest_limits/);
    const request = post(
      'https://legacy.example.net' + legacyPath,
      {
        guild_id: synthetic.guild_id,
        channel_id: synthetic.channel_id,
        urls: [synthetic.url],
      },
      oldToken,
    );
    const response = await handlePublisher(
      request,
      {
        DISCOVERY_ENABLED: 'true',
        DISCOVERY_INGEST_ENABLED: 'true',
        EVENTS_DB: { prepare: () => assert.fail('legacy route must not touch canonical D1') },
      },
      {},
    );
    assert.equal(response.status, 404);
    assert.equal(root.prepare('SELECT count(*) AS n FROM discovery_candidates').get().n, 0);
  } finally {
    root.close();
    legacy.close();
  }
});

test('candidate ingress does not accept legacy batch, backfill, old credentials or unverified operator scope', async () => {
  const env = {
    SHARE_ENABLED: 'true',
    ACK_OPERATOR_ONLY_SHARING: 'true',
    SHARE_ORIGIN: origin,
    SHARE_GUILD_ID: synthetic.guild_id,
    SHARE_CHANNEL_IDS: synthetic.channel_id,
    SHARE_TOKEN: newToken,
    SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
    SOURCE_RULES: '[{"origin":"https://connpass.com","pathPrefix":"/event/"}]',
    EVENTS_DB: { prepare: () => assert.fail('rejected input must not read or write D1') },
  };
  const url = origin + '/share';
  const oldBatch = {
    guild_id: synthetic.guild_id,
    channel_id: synthetic.channel_id,
    urls: [synthetic.url],
  };
  assert.equal((await handleCommunityShare(post(url, oldBatch, oldToken), env)).status, 401);
  assert.equal((await handleCommunityShare(post(url, oldBatch), env)).status, 403);
  assert.equal(
    (await handleCommunityShare(post(url, { ...synthetic, backfill: true }), env)).status,
    403,
  );
  assert.equal(
    (
      await handleCommunityShare(post(url, synthetic), {
        ...env,
        ACK_OPERATOR_ONLY_SHARING: 'false',
      })
    ).status,
    404,
  );
  assert.equal(
    (await handleCommunityShare(post(url, synthetic), { ...env, SHARE_ENABLED: 'false' })).status,
    404,
  );
  assert.equal(
    (
      await handleCommunityShare(post(url, synthetic), {
        ...env,
        SHARE_CHANNEL_IDS: '123456789012345680',
      })
    ).status,
    403,
  );
  assert.equal(
    (await handleCommunityShare(post(url, { ...synthetic, author_id: synthetic.guild_id }), env))
      .status,
    403,
  );
});

test('new operator-only community ingress into canonical synthetic schema records no automatic grant or public event', async () => {
  const root = rootSchema();
  try {
    // Minimal D1 API over disposable SQLite for the single reviewed Connpass URL
    // path. No external requests; Connpass API import remains disabled.
    const db = {
      prepare(sql) {
        const statement = root.prepare(sql);
        return {
          bind(...values) {
            return {
              first: async () => statement.get(...values) ?? null,
              run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
            };
          },
        };
      },
    };
    const env = {
      SHARE_ENABLED: 'true',
      ACK_OPERATOR_ONLY_SHARING: 'true',
      SHARE_ORIGIN: origin,
      SHARE_GUILD_ID: synthetic.guild_id,
      SHARE_CHANNEL_IDS: synthetic.channel_id,
      SHARE_TOKEN: newToken,
      SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: '[{"origin":"https://connpass.com","pathPrefix":"/event/"}]',
      EVENTS_DB: db,
    };
    const first = await handleCommunityShare(post(origin + '/share', synthetic), env);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { accepted: true, duplicate: false });
    const replay = await handleCommunityShare(post(origin + '/share', synthetic), env);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { accepted: true, duplicate: true });
    assert.equal(root.prepare('SELECT count(*) AS n FROM community_shared_urls').get().n, 1);
    for (const name of [
      'events',
      'community_events',
      'community_occurrence_actions',
      'discovery_candidates',
      'independent_source_policies',
    ]) {
      assert.equal(root.prepare(`SELECT count(*) AS n FROM ${name}`).get().n, 0, name);
    }
  } finally {
    root.close();
  }
});

test('repository operations cannot accidentally deploy over either legacy Publisher target', () => {
  const config = readFileSync('workers/publisher/wrangler.example.toml', 'utf8');
  assert.match(config, /^name = "event-community-publisher-candidate"$/m);
  assert.match(config, /^workers_dev = false$/m);
  assert.match(config, /^preview_urls = false$/m);
  assert.match(config, /^database_id = "00000000-0000-0000-0000-000000000000"$/m);
  assert.doesNotMatch(config, /^\s*(routes?|crons)\s*=/m);
  assert.doesNotMatch(config, /^\s*\[triggers\]/m);
  for (const flag of [
    'PUBLISHER_ENABLED',
    'MEMBER_CATALOG_ENABLED',
    'SOURCE_FETCH_ENABLED',
    'SOURCE_CRON_ENABLED',
    'SCHOLARSHIP_CHECK_ENABLED',
  ]) {
    assert.match(config, new RegExp(`^${flag} = "false"$`, 'm'));
  }
  for (const field of [
    'MEMBER_CATALOG_PILOT_GUILD_ID',
    'MEMBER_CATALOG_PILOT_CHANNEL_ID',
    'MEMBER_CATALOG_PILOT_OWNER_ID',
  ]) {
    assert.match(config, new RegExp(`^${field} = ""$`, 'm'));
  }
  const workflow = readFileSync('.github/workflows/deploy-publisher-staging.yml', 'utf8');
  assert.match(workflow, /Refuse legacy Publisher staging overwrite/);
  assert.match(workflow, /^\s+exit 1$/m);
  assert.doesNotMatch(
    workflow,
    /\$\{\{\s*secrets\.|wrangler\s+(deploy|d1\s+migrations\s+apply|secret\s+put)|register-publisher\.mjs|^\s+environment:/m,
  );
  const generator = spawnSync(process.execPath, ['scripts/create-publisher-staging-config.mjs'], {
    encoding: 'utf8',
    env: {},
  });
  assert.equal(generator.status, 1);
  assert.match(generator.stderr, /Publisher staging deployment is blocked/);
});
