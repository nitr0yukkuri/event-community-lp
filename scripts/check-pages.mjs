import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createLocalPagesProject } from './local-pages-project.mjs';
import { checkPagesAnalytics } from './check-pages-analytics.mjs';
const require = createRequire(import.meta.url);
const paths = [dirname(require.resolve('wrangler'))];
const { Miniflare, convertV4MiniflareOptions } = require(require.resolve('miniflare', { paths }));
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const output = resolve('.wrangler/pages-check.mjs');
await mkdir(resolve('.wrangler'), { recursive: true });
const root = await createLocalPagesProject();
try {
  execFileSync(
    process.execPath,
    [wrangler, 'pages', 'functions', 'build', 'functions', '--outfile', output],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
} finally {
  await rm(root, { recursive: true, force: true });
}

// Exercise the actual compiled Pages routing in the pinned local runtime.
// A closed outbound fixture prevents any production or external request.
const bundle = await readFile(output);
const boundary = bundle.toString('utf8', 0, 128).split('\r\n')[0].slice(2);
const form = await new Response(bundle, {
  headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary },
}).formData();
const metadata = JSON.parse(form.get('metadata'));
const script = await form.get(metadata.main_module).text();
let mode,
  expected,
  calls = 0;
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    port: 0,
    modules: true,
    script,
    compatibilityDate: '2026-12-10',
    // Deliberately do not add fetch_redirect_error or any production bindings.
    telemetry: { enabled: false },
    logRequests: false,
    serviceBindings: { ASSETS: async () => new Response('Not Found', { status: 404 }) },
    outboundService: async (request) => {
      calls++;
      assert.equal(request.url, 'https://event-community-lp.tsaba.workers.dev/api/members');
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.get('Accept'), 'application/json');
      for (const key of [
        'authorization',
        'cookie',
        'cf-connecting-ip',
        'x-forwarded-for',
        'x-private',
      ])
        assert.equal(request.headers.get(key), null, key);
      if (mode === 'redirect') return Response.redirect('https://other.example.net/');
      if (mode === 'unavailable') return Response.json({ error: 'private' }, { status: 503 });
      expected = {
        count: mode === 'stale' ? 159 : 160,
        updatedAt: new Date(Date.now() - (mode === 'stale' ? 3 * 60 * 60 * 1000 : 0)).toISOString(),
        stale: mode === 'stale',
      };
      if (mode === 'oversize') return Response.json({ ...expected, private: 'x'.repeat(5000) });
      if (mode === 'body-timeout') {
        let timer;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{'));
              timer = setTimeout(() => {
                try {
                  controller.enqueue(new TextEncoder().encode('}'));
                  controller.close();
                } catch {
                  // The client may already have cancelled.
                }
              }, 8000);
            },
            cancel() {
              clearTimeout(timer);
            },
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      }
      return Response.json(expected, {
        headers: {
          'Cache-Control': 'public, max-age=60, s-maxage=300',
          Age: '1',
          'X-Private': 'fixture',
        },
      });
    },
  }),
);
try {
  assert.equal((await mf.ready).hostname, '127.0.0.1');
  for (const scenario of [
    'fresh',
    'stale',
    'unavailable',
    'oversize',
    'redirect',
    'body-timeout',
  ]) {
    mode = scenario;
    const start = performance.now();
    const result = await mf.dispatchFetch('https://techsaba.pages.dev/api/members?private=ignore', {
      headers: {
        Authorization: 'fixture',
        Cookie: 'fixture',
        'CF-Connecting-IP': '192.0.2.1',
        'X-Forwarded-For': '192.0.2.1',
        'X-Private': 'fixture',
      },
    });
    const body = await result.json();
    const elapsed = performance.now() - start;
    if (mode === 'fresh' || mode === 'stale') {
      assert.equal(result.status, 200);
      assert.deepEqual(body, expected);
      assert.equal(result.headers.get('Cache-Control'), 'public, max-age=59, s-maxage=299');
      assert.equal(result.headers.get('X-Private'), null);
    } else {
      assert.equal(result.status, 503);
      assert.deepEqual(body, { error: 'snapshot unavailable' });
      assert.equal(result.headers.get('Cache-Control'), 'no-store');
    }
    if (mode === 'body-timeout') {
      // Unit tests pin the exact 3s deadline. Permit runner scheduling jitter
      // here, but the response must not wait for the fixture's 8s body.
      assert.ok(elapsed >= 2500 && elapsed < 6500, 'deadline must beat delayed body');
    }
    console.log('Pages members synthetic HTTP:', mode, result.status, Math.round(elapsed), 'ms');
  }
  assert.equal(calls, 6, 'one upstream per request; no retry or redirect');
} finally {
  await mf.dispose();
}

await checkPagesAnalytics(script);
