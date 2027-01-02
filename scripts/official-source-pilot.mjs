// Local-only first-publication rehearsal. No remote binding or public writer.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { handleEditor } from '../workers/editor/index.mjs';
import { validateEvent, instant } from '../shared/catalog/domain.mjs';
import {
  appSchemaSql,
  independentTablesSql,
  migrationsSql,
  occurrenceSchemaSql,
  reviewedSchema,
  schemaSql,
  verifyPilotSchema,
} from './preflight-mcp-pilot.mjs';

export const TARGET = Object.freeze({
  databaseId: '6a3c2fd3-85df-43fa-9a37-17eb74348198',
  databaseName: 'event-community-catalog',
  binding: 'EVENTS_DB',
});
const LOCAL = '00000000-0000-0000-0000-000000000000';
const URL = 'https://www.stat.go.jp/rikatsuyou/training/';
const TERMS = 'https://www.stat.go.jp/info/riyou.html';
const ORIGIN = 'https://www.stat.go.jp';
const POLICY_ID = 'stat-first-seminar-20270114';
const EXPIRY = '2027-01-14T12:00:00.000Z';
const EDITOR_ORIGIN = 'https://official-pilot.example.net';
const phases = ['prepare', 'preview', 'confirm', 'approve', 'grant', 'revoke'];
export const assertCanonicalTarget = (target) => {
  assert.ok(isDeepStrictEqual(target, TARGET), 'Unexpected production target');
};

export function officialFacts(checkedAt) {
  const checked = instant(checkedAt, 'Official source review', true);
  if (Date.parse(checked.utc) > Date.now() || checked.utc >= EXPIRY)
    throw Error('Invalid source review time');
  const event = {
    url: URL,
    name: 'ビジネスパーソン向け統計データ利活用セミナー（第1回）',
    start: '2027-01-14T18:00+09:00',
    end: '2027-01-14T21:00+09:00',
    organizer: '総務省統計局',
    format: 'online',
    category: 'other',
    address_country: 'JP',
    audiences: ['professional'],
    source_checked_at: checked.original,
    technical_relevance: 'yes',
    listing_permission: 'yes',
    support: 'unknown',
    registration: 'unknown',
  };
  return {
    event,
    policy: {
      id: POLICY_ID,
      origin: ORIGIN,
      terms_url: TERMS,
      reviewed_at: checked.utc,
      expires_at: EXPIRY,
      method: 'manual-official-page',
    },
    attribution:
      '総務省統計局公式ページを整理。出典URLと確認日時を明示。画像、説明文、連絡先、外部申込先の情報を転載しない。',
  };
}

const sqlRows = async (db, sql) => (await db.prepare(sql).all()).results;
async function verifyLocalSchema(db) {
  const ledger = verifyPilotSchema(
    {
      migrations: await sqlRows(db, migrationsSql),
      views: await sqlRows(db, schemaSql),
      occurrenceSchema: await sqlRows(db, occurrenceSchemaSql),
      independentTables: await sqlRows(db, independentTablesSql),
      appSchema: await sqlRows(db, appSchemaSql),
    },
    await reviewedSchema(),
  );
  // The isolated rehearsal is a fresh DB, never a reconciled live ledger.
  assert.equal(ledger, 'canonical');
}

export async function createLocalPilot({ db, localDatabaseId, checkedAt, authorizedReview }) {
  if (localDatabaseId !== LOCAL || authorizedReview !== true)
    throw Error('Explicit local-only fixture authorization required');
  await verifyLocalSchema(db);
  const facts = officialFacts(checkedAt);
  const { event, policy } = facts;
  const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  const env = {
    EVENTS_DB: db,
    EDITOR_ENABLED: 'true',
    EDITOR_ORIGIN,
    EDITOR_ACTOR_ID: 'official-pilot-fixture',
    EDITOR_TOKEN: token,
    EDITOR_DISCOVERY_ENABLED: 'false',
    EDITOR_RATE_LIMIT: { limit: async () => ({ success: true }) },
  };
  const command = async (action, fields = {}, operationId) => {
    const result = await handleEditor(
      new Request(EDITOR_ORIGIN + '/editor', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...fields, ...(operationId ? { operationId } : {}) }),
      }),
      env,
    );
    if (!result.ok) throw Error(action + ' refused: ' + result.status);
    return (await result.json()).result;
  };
  const exactPreview = async (slug) => {
    const preview = await command('preview', { slug });
    assert.equal(preview.version, 1);
    assert.ok(isDeepStrictEqual(preview.event, validateEvent(event)), 'Unexpected event revision');
    return preview;
  };
  const exactPolicy = async () => {
    const list = await command('independentPolicies');
    assert.equal(list.length, 1, 'Only this fixture policy is permitted');
    const p = list[0];
    assert.ok(isDeepStrictEqual({ ...p, revoked: undefined }, { ...policy, revoked: undefined }));
    assert.equal(p.revoked, 0);
  };
  const exactProof = async (slug, proofId) => {
    assert.ok(typeof proofId === 'string' && proofId.length > 0);
    const result = await db
      .prepare(
        'SELECT COUNT(*) AS n FROM independent_official_attestations i JOIN events e ON e.id=i.event_id WHERE e.slug=? AND i.id=? AND i.version=1 AND i.policy_id=? AND i.source_url=?',
      )
      .bind(slug, proofId, POLICY_ID, URL)
      .first();
    assert.equal(result.n, 1, 'Wrong proof or occurrence');
  };
  // One explicit local phase per call. Do not infer approval from preparation.
  const run = async ({ phase, slug, proofId, operationId, consent }) => {
    assert.ok(phases.includes(phase), 'Invalid phase');
    assert.equal(consent, phase, 'Explicit phase confirmation required');
    if (phase !== 'preview') assert.match(operationId ?? '', /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/);
    if (phase === 'prepare') {
      assert.ok(Date.parse(policy.expires_at) > Date.now(), 'Source policy expired');
      const counts = await db
        .prepare(
          'SELECT (SELECT count(*) FROM events) AS events,(SELECT count(*) FROM independent_source_policies) AS policies',
        )
        .first();
      assert.equal(counts.events, 0, 'Fixture requires an empty catalog');
      assert.equal(counts.policies, 0, 'Fixture requires no pre-existing policies');
      // Config-owned, reviewed single policy. All event writes remain native Editor actions.
      await db
        .prepare(
          'INSERT INTO independent_source_policies (id,origin,terms_url,reviewed_at,expires_at,method) VALUES(?,?,?,?,?,?)',
        )
        .bind(
          policy.id,
          policy.origin,
          policy.terms_url,
          policy.reviewed_at,
          policy.expires_at,
          policy.method,
        )
        .run();
      await exactPolicy();
      return command(
        'addIndependentOfficial',
        {
          event,
          policyId: POLICY_ID,
          attest: {
            independentlyDiscovered: true,
            officialFactsOnly: true,
            termsReviewed: true,
            noPersonalData: true,
          },
        },
        operationId,
      );
    }
    // Rollback is allowed even after the policy expires. Still prove exact identity.
    if (phase !== 'revoke') {
      assert.ok(Date.parse(policy.expires_at) > Date.now(), 'Source policy expired');
      await exactPolicy();
    }
    const preview = await exactPreview(slug);
    await exactProof(slug, proofId);
    if (phase === 'preview') return preview;
    if (phase === 'confirm') {
      return command(
        'confirm',
        {
          slug,
          version: 1,
          event: preview.event,
          sources: Object.fromEntries(
            preview.requiredEvidence.map((key) => [
              key,
              { url: URL, checked_at: event.source_checked_at },
            ]),
          ),
        },
        operationId,
      );
    }
    if (phase === 'approve') return command('approve', { slug, version: 1 }, operationId);
    if (phase === 'revoke') return command('revokeOccurrence', { slug }, operationId);
    const status = await command('occurrenceStatus', { slug });
    assert.equal(status.head_version, 1);
    assert.equal(status.published_version, 1);
    assert.equal(status.valid_independent_proof_id, proofId);
    assert.equal(status.sequence, 0, 'Only first explicit grant is allowed');
    return command(
      'grantIndependentOfficial',
      {
        slug,
        version: 1,
        proofId,
        publishedAt: status.published_at,
        priorSequence: status.sequence,
      },
      operationId,
    );
  };
  return { run };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) {
    // No production adapter is implemented; never silently connect to remote D1.
    console.error(
      'Live --apply is disabled pending scoped credential, remote binding and release review.',
    );
    process.exitCode = 1;
  } else {
    console.log(
      JSON.stringify({
        mode: 'plan-only',
        target: TARGET,
        url: URL,
        termsUrl: TERMS,
        expiresAt: EXPIRY,
        phases,
        remote: false,
      }),
    );
  }
}
