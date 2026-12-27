import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { analyticsMarkup } from '../shared/site/analytics.mjs';

const browserAnalytics = readFileSync(
  new URL('../public/site-analytics.js', import.meta.url),
  'utf8',
);

test('Search Console verification is a complete, bounded meta element', () => {
  assert.equal(
    analyticsMarkup({ includeSearchConsoleVerification: true, googleVerificationToken: 'abc_123' }),
    '<meta name="google-site-verification" content="abc_123">',
  );
  assert.equal(
    analyticsMarkup({
      includeSearchConsoleVerification: true,
      googleVerificationToken: 'bad" onload="x',
    }),
    '',
  );
  assert.equal(analyticsMarkup({ googleVerificationToken: 'abc_123' }), '');
});

test('GA4 needs a valid ID and explicit privacy acknowledgement', () => {
  assert.equal(analyticsMarkup({ ga4MeasurementId: 'G-123ABC' }), '');
  assert.equal(
    analyticsMarkup({ ga4MeasurementId: 'G-123ABC', ga4PrivacyAcknowledged: 'true' }),
    '',
  );
  assert.equal(analyticsMarkup({ ga4MeasurementId: 'invalid', ga4PrivacyAcknowledged: true }), '');
  assert.match(
    analyticsMarkup({ ga4MeasurementId: 'G-123ABC', ga4PrivacyAcknowledged: true }),
    /data-ga4-id="G-123ABC"/,
  );
  const cf = analyticsMarkup({ ga4MeasurementId: 'G-123ABC', cloudflareAnalyticsToken: 'token' });
  assert.match(cf, /data-cf-token="token"/);
  assert.doesNotMatch(cf, /data-ga4-id/);
});

test('dynamic pages require acknowledgement before injecting GA4 and relaxing CSP', async () => {
  const { handleSite } = await import('../workers/site/index.mjs');
  let appended = '';
  const previous = globalThis.HTMLRewriter;
  globalThis.HTMLRewriter = class {
    on(_selector, handler) {
      this.handler = handler;
      return this;
    }
    transform(response) {
      this.handler.element({
        append: (html) => {
          appended = html;
        },
      });
      return response;
    }
  };
  try {
    const req = () => new Request('https://community.example.net/events/');
    const env = { GA4_MEASUREMENT_ID: 'G-123ABC', CATALOG_ENABLED: 'false' };
    const blocked = await handleSite(req(), env);
    assert.equal(appended, '');
    assert.doesNotMatch(blocked.headers.get('Content-Security-Policy'), /googletagmanager/);
    const allowed = await handleSite(req(), { ...env, GA4_PRIVACY_ACK: 'true' });
    assert.match(appended, /data-ga4-id="G-123ABC"/);
    assert.match(allowed.headers.get('Content-Security-Policy'), /googletagmanager/);
  } finally {
    if (previous === undefined) delete globalThis.HTMLRewriter;
    else globalThis.HTMLRewriter = previous;
  }
});

test('official event clicks and Discord invite clicks are counted separately without destination URLs', () => {
  let clickHandler;
  class FakeElement {}
  const window = {
    location: { origin: 'https://community.example.net', pathname: '/events/example/' },
    dataLayer: [],
  };
  const document = {
    currentScript: { dataset: { ga4Id: 'G-123ABC' } },
    addEventListener: (name, callback) => {
      if (name === 'click') clickHandler = callback;
    },
    createElement: () => ({}),
    head: { appendChild() {} },
  };
  runInNewContext(browserAnalytics, {
    document,
    window,
    Element: FakeElement,
    URL,
    Date,
    encodeURIComponent,
  });

  const click = (href, dataset = {}) => {
    const target = new FakeElement();
    target.closest = () => ({ href, dataset });
    clickHandler({ target });
  };
  click('https://connpass.com/event/123/?private=omit', { analyticsEvent: 'official-event' });
  click('https://discord.gg/invite-code');
  click('https://community.example.net/events/another/', { analyticsEvent: 'official-event' });
  click('https://example.net/unmarked');

  const events = window.dataLayer
    .map((entry) => JSON.parse(JSON.stringify(Array.from(entry))))
    .filter(([kind]) => kind === 'event')
    .map(([, name, params]) => ({ name, params }));
  assert.deepEqual(
    events.map((event) => event.name),
    ['official_event_click', 'discord_invite_click'],
  );
  assert.deepEqual(events[0].params, {
    link_domain: 'connpass.com',
    page_location: 'https://community.example.net/events/example/',
  });
  assert.deepEqual(events[1].params, {
    link_domain: 'discord.gg',
    page_location: 'https://community.example.net/events/example/',
  });
  assert.doesNotMatch(JSON.stringify(events), /private=omit|invite-code|\\/event\\/123/);
});
