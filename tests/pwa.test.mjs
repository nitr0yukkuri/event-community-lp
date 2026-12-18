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

function loadServiceWorker({ cacheEntries = new Map(), fetchImpl }) {
  const listeners = {};
  let cachePutCount = 0;
  const cache = {
    addAll: async () => {},
    put: async () => {
      cachePutCount++;
    },
  };
  const storage = {
    open: async () => cache,
    keys: async () => [],
    match: async (request) => {
      const path = typeof request === 'string' ? request : new URL(request.url).pathname;
      return cacheEntries.get(path);
    },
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
  });

  return {
    listeners,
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
  assert.equal(worker.cachePutCount, 0);
});
