import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedGate, evaluateFive, EVAL_CASES } from '../scripts/eval-workers-ai.mjs';
const account = 'a'.repeat(32),
  token = 'synthetic-test-token-never-log';
const now = Date.parse('2027-01-01T01:00:00Z');
const env = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_RUN_ATTEMPT: '1',
  AI_EVAL_ACK: 'verified-free-only-no-prod',
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: token,
  AI_EVAL_CONFIRMED_ACCOUNT: account,
  AI_EVAL_FREE_CHECKED_AT: '2027-01-01T00:59:00Z',
  AI_EVAL_FREE_REMAINING: '10000',
};
const p = (field, value, evidence) => ({ field, value, evidence });
const replies = [
  { proposals: [p('category', 'meetup', 'ミートアップ')], question: 'none' },
  {
    proposals: [p('q', 'React', 'React'), p('category', 'meetup', 'ミートアップ')],
    question: 'none',
  },
  {
    proposals: [p('audience', 'beginner', 'ビギナー'), p('category', 'meetup', '輪読会')],
    question: 'none',
  },
  {
    proposals: [p('region', 'kansai', '近畿'), p('category', 'meetup', 'もくもく会')],
    question: 'none',
  },
  { proposals: [p('q', 'React', 'React')], question: 'other' },
];
const result = (response, usage = { prompt_tokens: 1000, completion_tokens: 100 }) =>
  Response.json({ success: true, result: { response, usage } });

test('evaluation requires exact main manual first run, fresh matching free account attestation', () => {
  assert.equal(checkedGate(env, now).remaining, 10000);
  for (const override of [
    { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_ACTIONS: 'false' },
    { AI_EVAL_ACK: 'yes' },
    { AI_EVAL_CONFIRMED_ACCOUNT: 'b'.repeat(32) },
    { AI_EVAL_FREE_CHECKED_AT: '2027-01-01T00:49:59Z' },
    { AI_EVAL_FREE_CHECKED_AT: '2027-01-01T01:00:01Z' },
    { AI_EVAL_FREE_REMAINING: '3999' },
    { AI_EVAL_FREE_REMAINING: '10001' },
    { CLOUDFLARE_API_TOKEN: '' },
  ])
    assert.throws(() => checkedGate({ ...env, ...override }, now), /gate-denied/);
});
test('five fixed cases use exact official REST payload, actual public catalog API and sanitized metrics', async () => {
  let calls = 0;
  const report = await evaluateFive(checkedGate(env, now), async (url, options) => {
    assert.equal(
      url,
      'https://api.cloudflare.com/client/v4/accounts/' +
        account +
        '/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    );
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.ok(options.signal);
    const req = JSON.parse(options.body);
    assert.equal(req.max_tokens, 220);
    assert.equal(req.temperature, 0);
    assert.equal(req.messages.length, 2);
    assert.equal(req.response_format.type, 'json_schema');
    assert.ok(Buffer.byteLength(options.body) <= 6000);
    return result(replies[calls++]);
  });
  assert.equal(calls, 5);
  assert.equal(report.completed, 5);
  assert.equal(report.halt, null);
  assert.equal(report.summary.actual.exact, 4);
  assert.equal(report.summary.direct.exact, 4);
  assert.equal(report.falseReady, 0);
  assert.ok(report.cases.every((x) => x.transport.schemaValid));
  const encoded = JSON.stringify(report);
  for (const privateValue of [token, account, ...EVAL_CASES.map((c) => c.query), 'ミートアップ'])
    assert.ok(!encoded.includes(privateValue));
});
test('missing usage, forbidden/rate limit, wrong schema or timeout stop without retry', async () => {
  for (const [expected, respond] of [
    ['usage-unavailable', () => result(replies[0], null)],
    ['http-error', () => new Response('do not leak server errors', { status: 403 })],
    ['http-error', () => new Response('do not leak server errors', { status: 429 })],
    ['invalid-schema', () => result('not JSON')],
    [
      'transport-error',
      () => {
        throw Error('sensitive failure detail');
      },
    ],
    ['usage-stop', () => result(replies[0], { prompt_tokens: 24000, completion_tokens: 100 })],
  ]) {
    let count = 0;
    const report = await evaluateFive(checkedGate(env, now), async () => {
      count++;
      return respond();
    });
    assert.equal(count, 1, expected);
    assert.equal(report.completed, 1);
    assert.equal(report.halt, expected);
    assert.doesNotMatch(
      JSON.stringify(report),
      /sensitive failure detail|do not leak server errors/,
    );
  }
});
test('invalid evidence stops the remaining calls', async () => {
  let count = 0;
  // Perfectly valid lexical groundings on the first query, but an incomplete candidate
  // cannot be confirmed. A malformed/unsupported contract stops rather than retrying.
  const report = await evaluateFive(checkedGate(env, now), async () => {
    count++;
    return result({ proposals: [p('category', 'meetup', 'not-in-fragment')], question: 'none' });
  });
  assert.equal(count, 1);
  assert.equal(report.halt, 'contract-rejected');
  assert.equal(report.falseReady, 0);
});
