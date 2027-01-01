import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  InputError,
  eventPhase,
  identityKey,
  instant,
  registrationStatus,
  requirePublishable,
  validateEvent,
} from '../shared/catalog/domain.mjs';
import { classifyOfficial } from '../shared/catalog/taxonomy.mjs';
import { catalog } from '../shared/catalog/repository.mjs';

const manifest = JSON.parse(
  readFileSync(new URL('./fixtures/official-source-evaluation.json', import.meta.url), 'utf8'),
);
const find = (id) => manifest.cases.find((item) => item.id === id);
const now = Date.parse('2027-01-01T12:00:00+09:00');

test('source-evaluation records retain provenance and are not publication approvals', () => {
  assert.equal(manifest.checkedOn, '2027-01-01');
  assert.equal(manifest.cases.length, 7);
  for (const item of manifest.cases) {
    const source = manifest.sources[item.source];
    assert.ok(source.policyUrl.startsWith('https://'));
    assert.ok(source.license && source.attribution && item.evidenceLocator);
    assert.equal(new URL(item.officialUrl).origin, new URL(source.policyUrl).origin);
    assert.equal(item.facts.listing_permission, undefined);
    assert.ok(item.manual.decision);
  }
});

test('source-based classifier baseline stays separate from manual category and rights decisions', () => {
  for (const item of manifest.cases) {
    const actual = classifyOfficial({ name: item.title, description: item.inputSummary });
    assert.equal(actual.category, item.expectedProposal.category, item.id);
    assert.deepEqual([...actual.tags].sort(), [...item.expectedProposal.tags].sort(), item.id);
    assert.equal(actual.requiresReview, true, item.id);
    assert.equal(actual.vocationalEligible, undefined, item.id);
    assert.equal(actual.support, undefined, item.id);
  }
});

test('date-only and ambiguous schedule facts must not acquire invented times or formats', () => {
  for (const id of ['statistics-python', 'digital-historical']) {
    const { facts } = find(id);
    assert.equal(facts.start, null);
    assert.throws(() => instant(facts.startDate, 'start', true), InputError);
    assert.throws(() => instant(facts.endDate, 'end', true), InputError);
    assert.throws(
      () =>
        validateEvent({
          name: find(id).title,
          url: find(id).officialUrl,
          start: facts.startDate,
          category: 'other',
          format: 'online',
        }),
      InputError,
    );
  }
  for (const id of ['statistics-python', 'digital-showcase']) {
    const { facts } = find(id);
    assert.equal(facts.deadline, null);
    assert.throws(() => instant(facts.deadlineDate, 'deadline', true), InputError);
  }
  const showcase = find('digital-showcase');
  assert.equal(showcase.facts.end, null);
  assert.ok(showcase.facts.endApproximate);
  const exactFieldsOnly = {
    name: showcase.title,
    url: showcase.officialUrl,
    start: showcase.facts.start,
    end: showcase.facts.end,
    deadline: showcase.facts.deadline,
    format: showcase.facts.format,
    location: showcase.facts.prefecture,
    category: 'other',
  };
  const reviewed = validateEvent(exactFieldsOnly);
  assert.equal(reviewed.end_at, null);
  assert.equal(reviewed.deadline_at, null);
  assert.throws(
    () => validateEvent({ ...exactFieldsOnly, deadline: showcase.facts.deadlineDate }),
    InputError,
  );
  const { facts } = find('kobe-program');
  assert.equal(facts.end, null);
  assert.equal(facts.endDateCandidates.length, 2);
  assert.equal(facts.format, null);
  assert.throws(
    () =>
      validateEvent({
        name: find('kobe-program').title,
        url: find('kobe-program').officialUrl,
        start: facts.start,
        category: 'other',
        format: facts.format,
      }),
    InputError,
  );
});

function memoryDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  const dir = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    sqlite.exec(readFileSync(new URL(name, dir), 'utf8'));
  }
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
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    withSession() {
      return db;
    },
  };
  return { db, sqlite };
}
const context = (n) => ({ actorId: 'test-actor', operationId: 'eval-' + n });
test('the same real official URL has three distinct occurrences in the local repository', async () => {
  const { db, sqlite } = memoryDb();
  try {
    const c = catalog(db);
    const entries = manifest.cases.filter((item) => item.id.startsWith('statistics-seminar-'));
    const keys = new Set();
    let n = 0;
    for (const item of entries) {
      assert.equal(item.facts.format, 'online');
      // The source confirms WEB seminars. Only the required category is
      // manually supplied for local identity testing, not for publication.
      const input = {
        name: item.title,
        url: item.officialUrl,
        start: item.facts.start,
        end: item.facts.end,
        format: item.facts.format,
        category: 'other',
      };
      keys.add(identityKey(validateEvent(input)));
      const created = await c.add(input, context(++n));
      const preview = await c.preview(created.slug);
      assert.equal(preview.event.registration, 'unknown');
      assert.equal(preview.event.support, 'unknown');
      assert.equal(preview.event.listing_permission, 'unknown');
      assert.throws(() => requirePublishable(preview.event, now), InputError);
      await assert.rejects(c.add(input, context(++n)), InputError);
    }
    assert.equal(keys.size, 3);
    assert.deepEqual(await c.list({ when: 'all' }), []);
    assert.deepEqual(await catalog(db, { communityOnly: true }).list({ when: 'all' }), []);
  } finally {
    sqlite.close();
  }
});

test('source student targeting, vocational support eligibility and fee remain distinct', () => {
  const kobe = find('kobe-program').facts;
  assert.equal(kobe.studentTarget, 'yes');
  assert.equal(kobe.vocationalEligible, 'yes');
  assert.equal(kobe.fee, 'free');
  assert.equal(kobe.travelSupport, 'no');
  assert.equal(kobe.support, 'unknown');
  // The domain's vocational_eligible field is a support axis, not general event eligibility.
  assert.throws(
    () =>
      validateEvent({
        name: find('kobe-program').title,
        url: find('kobe-program').officialUrl,
        start: kobe.start,
        format: 'offline',
        location: kobe.prefecture,
        category: 'other',
        support: 'unknown',
        vocational_eligible: 'yes',
      }),
    InputError,
  );
  const showcase = find('digital-showcase');
  assert.equal(showcase.facts.studentTarget, 'unknown');
  assert.equal(showcase.facts.vocationalEligible, 'unknown');
  assert.equal(showcase.facts.deadline, null);
  assert.equal(showcase.manual.decision, 'exclude-from-student-results');
  const course = find('statistics-python').facts;
  assert.equal(course.openToAnyone, true);
  assert.equal(course.support, 'unknown');
});

test('synthetic status checks use sourced dates only for context, not as precise start times', () => {
  const item = find('digital-historical');
  assert.equal(item.facts.eventStatus, 'completed');
  assert.ok(item.facts.endDate < manifest.checkedOn);
  // Here the clock is an explicitly synthetic domain-test value, not the historical event time.
  const synthetic = validateEvent({
    name: 'Synthetic completed event',
    url: 'https://events.example.net/test',
    start: '2023-11-10T12:00+09:00',
    category: 'hackathon',
    format: 'online',
    event_status: 'completed',
  });
  assert.equal(eventPhase(synthetic, now), 'completed');
  assert.equal(registrationStatus(synthetic, now), 'closed');
});
