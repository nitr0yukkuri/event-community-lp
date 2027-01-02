import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { renderPage } from '../shared/site/html.mjs';
import { headers, html } from '../shared/site/catalog/http.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('../public/manifest.webmanifest'));

test('PWA manifest icons match their declared dimensions and purposes', () => {
  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');

  for (const icon of manifest.icons) {
    const png = readFileSync(new URL('../public' + icon.src, import.meta.url));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }

  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));
});

test('Worker-rendered catalog pages expose the manifest and allow its registration under CSP', async () => {
  const page = renderPage({
    title: 'イベント一覧',
    description: '公開中の技術イベントを確認できます。',
    content: '<h1>イベント一覧</h1>',
    canonical: 'https://community.example.net/events/',
  });
  const response = html(page);
  const csp = headers()['Content-Security-Policy'];

  assert.match(page, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(page, /src="\/pwa-register\.js" defer/);
  assert.match(page, /tech-community-192\.png/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /worker-src 'self'/);
  assert.match(csp, /manifest-src 'self'/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('PWA registration runs whether the shared script loads before or after window load', async () => {
  const source = read('../public/pwa-register.js');

  for (const readyState of ['loading', 'complete']) {
    const calls = [];
    let loadHandler;
    const context = {
      navigator: {
        serviceWorker: {
          register: (...args) => {
            calls.push(args);
            return Promise.resolve();
          },
        },
      },
      document: { readyState },
      window: {
        addEventListener: (name, handler, options) => {
          assert.equal(name, 'load');
          assert.equal(options.once, true);
          loadHandler = handler;
        },
      },
    };

    vm.runInNewContext(source, context);
    if (readyState === 'loading') loadHandler();
    await Promise.resolve();

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], '/sw.js');
    assert.equal(calls[0][1].scope, '/');
  }
});

function loadServiceWorker({ cacheEntries = new Map(), fetchImpl, cacheNames = [] }) {
  const listeners = {};
  let cachePutCount = 0;
  const deleted = [];
  const cache = {
    addAll: async () => {},
    match: async (request) => {
      const path = typeof request === 'string' ? request : new URL(request.url).pathname;
      return cacheEntries.get(path);
    },
    put: async (key, response) => {
      cachePutCount++;
      cacheEntries.set(typeof key === 'string' ? key : new URL(key.url).pathname, response);
    },
    delete: async (key) => cacheEntries.delete(key),
  };
  const storage = {
    open: async () => cache,
    keys: async () => cacheNames,
    delete: async (name) => deleted.push(name),
  };
  const self = {
    location: { origin: 'https://community.example.net' },
    clients: { claim: async () => {} },
    addEventListener: (name, handler) => {
      listeners[name] = handler;
    },
    skipWaiting: async () => {},
  };

  vm.runInNewContext(read('../public/sw.js'), {
    self,
    caches: storage,
    fetch: fetchImpl,
    URL,
    Response,
    Headers,
  });

  return {
    listeners,
    deleted,
    get cachePutCount() {
      return cachePutCount;
    },
  };
}

async function fetchThrough(worker, request) {
  let responsePromise;
  worker.listeners.fetch({
    request,
    respondWith: (response) => {
      responsePromise = Promise.resolve(response);
    },
  });
  return responsePromise;
}

test('uncached offline navigations show offline.html before falling back to the cached homepage', async () => {
  const home = { page: 'home' };
  const offline = { page: 'offline' };
  const worker = loadServiceWorker({
    cacheEntries: new Map([
      ['/', home],
      ['/offline.html', offline],
    ]),
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });

  const response = await fetchThrough(worker, {
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net/events/not-previously-cached/',
  });

  assert.equal(response, offline);
});

test('Worker-rendered no-store pages are never added to the service-worker cache', async () => {
  const response = {
    ok: true,
    type: 'basic',
    headers: { get: () => 'private, no-store' },
    clone() {
      return this;
    },
  };
  const worker = loadServiceWorker({ fetchImpl: async () => response });

  const result = await fetchThrough(worker, {
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net/events/private-preview/',
  });

  assert.equal(result, response);
  const staticResult = await fetchThrough(worker, {
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net/about/',
  });
  assert.equal(staticResult, response);
  assert.equal(worker.cachePutCount, 0);
});

test('redirected offline response is reconstructed without dropping security headers', async () => {
  const fallback = new Response('offline fixture', {
    headers: {
      'Content-Type': 'text/html',
      'Content-Security-Policy': "default-src 'none'",
      'Content-Encoding': 'gzip',
      'Content-Length': '99',
    },
  });
  Object.defineProperty(fallback, 'redirected', { value: true });
  const worker = loadServiceWorker({
    cacheEntries: new Map([['/offline.html', fallback]]),
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  const response = await fetchThrough(worker, {
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net/unvisited/',
  });
  assert.equal(await response.text(), 'offline fixture');
  assert.equal(response.redirected, false);
  assert.equal(response.headers.get('Content-Security-Policy'), "default-src 'none'");
  assert.equal(response.headers.get('Content-Length'), null);
  assert.equal(response.headers.get('Content-Encoding'), null);
});

test('catalog navigations never use or populate cached event data', async () => {
  const stale = { page: 'revoked' };
  const offline = { page: 'offline' };
  const response = {
    ok: true,
    type: 'basic',
    headers: { get: () => 'public, max-age=60' },
    clone() {
      return this;
    },
  };
  const cacheEntries = new Map([
    ['/events/revoked/', stale],
    ['/scholarships/', stale],
    ['/guides/not-a-built-guide/', stale],
    ['/ai-tools/', stale],
    ['/offline.html', offline],
  ]);
  for (const path of [
    '/events/revoked/',
    '/scholarships/',
    '/guides/student-support/?q=private',
    '/guides/not-a-built-guide/',
    '/ai-tools/',
  ]) {
    const request = {
      method: 'GET',
      mode: 'navigate',
      url: 'https://community.example.net' + path,
    };
    const online = loadServiceWorker({ cacheEntries, fetchImpl: async () => response });
    assert.equal(await fetchThrough(online, request), response);
    assert.equal(online.cachePutCount, 0);
    const disconnected = loadServiceWorker({
      cacheEntries,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(await fetchThrough(disconnected, request), offline);
  }
});

test('activation clears old PWA caches but does not touch unrelated caches', async () => {
  const worker = loadServiceWorker({
    cacheNames: ['event-community-pwa-v1', 'event-community-pwa-v2', 'unrelated'],
  });
  let activation;
  worker.listeners.activate({
    waitUntil: (promise) => {
      activation = promise;
    },
  });
  await activation;
  assert.deepEqual(worker.deleted, ['event-community-pwa-v1']);
});

test('known static paths normalize one trailing slash and purge definitive privacy or removal responses', async () => {
  const offline = { page: 'offline' };
  const response = {
    ok: true,
    type: 'basic',
    status: 200,
    headers: { get: () => 'public, max-age=60' },
    clone() {
      return this;
    },
  };
  const request = (path) => ({
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net' + path,
  });
  const entries = new Map([['/offline.html', offline]]);
  const goOffline = () =>
    loadServiceWorker({
      cacheEntries: entries,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
  const key = '/guides/student-support/';
  for (const [status, control] of [
    [200, 'private'],
    [200, 'no-store'],
    [404, 'public'],
    [410, 'public'],
  ]) {
    const cacheOnline = loadServiceWorker({
      cacheEntries: entries,
      fetchImpl: async () => response,
    });
    assert.equal(await fetchThrough(cacheOnline, request('/guides/student-support')), response);
    assert.equal(entries.get(key), response);
    assert.equal(await fetchThrough(goOffline(), request(key)), response);
    const removal = { ...response, status, ok: status === 200, headers: { get: () => control } };
    const removed = loadServiceWorker({ cacheEntries: entries, fetchImpl: async () => removal });
    assert.equal(await fetchThrough(removed, request('/guides/student-support')), removal);
    assert.equal(entries.has(key), false);
    assert.equal(await fetchThrough(goOffline(), request(key)), offline);
  }
});

test('a transient online failure does not erase a valid static guide', async () => {
  const guide = { page: 'guide' };
  const cacheEntries = new Map([['/guides/student-support/', guide]]);
  const transient = { ok: false, status: 503, type: 'basic', headers: { get: () => '' } };
  const request = {
    method: 'GET',
    mode: 'navigate',
    url: 'https://community.example.net/guides/student-support/',
  };
  assert.equal(
    await fetchThrough(
      loadServiceWorker({ cacheEntries, fetchImpl: async () => transient }),
      request,
    ),
    transient,
  );
  assert.equal(cacheEntries.get('/guides/student-support/'), guide);
});
