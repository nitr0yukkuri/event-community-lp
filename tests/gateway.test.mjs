import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import gatewayWorker, { DiscordGateway } from '../workers/gateway/index.mjs';

if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });

test('Gateway control endpoints require the separate bearer secret', async () => {
  let forwarded = false;
  const env = {
    DISCORD_BOT_TOKEN: 'discord-token',
    GATEWAY_CONTROL_TOKEN: 'control-token',
    DISCORD_GATEWAY: {
      idFromName: () => 'gateway-id',
      get: () => ({
        fetch: async () => {
          forwarded = true;
          return Response.json({ state: 'online' });
        },
      }),
    },
  };

  const response = await gatewayWorker.fetch(
    new Request('https://gateway.example/start', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' },
    }),
    env,
  );

  assert.equal(response.status, 401);
  assert.equal(forwarded, false);
});

test('Gateway identifies without privileged intents and recovers after an explicit restart', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const requests = [];

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    readyState = MockWebSocket.CONNECTING;
    listeners = new Map();
    sent = [];

    constructor(url) {
      this.url = String(url);
      requests.push(this);
    }

    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(listener);
      this.listeners.set(type, listeners);
    }

    emit(type, event = {}) {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }

    send(payload) {
      this.sent.push(JSON.parse(payload));
    }

    close(code, reason) {
      this.readyState = MockWebSocket.CLOSED;
      this.closeCode = code;
      this.closeReason = reason;
      this.emit('close', { code, reason });
    }
  }

  globalThis.WebSocket = MockWebSocket;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://discord.com/api/v10/gateway/bot');
    assert.equal(init.headers.Authorization, 'Bot discord-token');
    return Response.json({
      url: 'wss://gateway.discord.gg',
      session_start_limit: { remaining: 10 },
    });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWebSocket) Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    else delete globalThis.WebSocket;
  });

  const gateway = new DiscordGateway(
    {
      storage: {
        getAlarm: async () => 1,
        setAlarm: async () => {},
      },
    },
    { DISCORD_BOT_TOKEN: 'discord-token' },
  );

  const response = await gateway.fetch(
    new Request('https://gateway.internal/ensure', { method: 'POST' }),
  );
  assert.equal(response.status, 200);
  await new Promise((resolve) => setImmediate(resolve));

  const socket = requests[0];
  assert.ok(socket);
  assert.equal(socket.url, 'wss://gateway.discord.gg/?v=10&encoding=json');
  socket.readyState = MockWebSocket.OPEN;
  socket.emit('open');
  socket.emit('message', {
    data: JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }),
  });
  const identify = socket.sent.find((packet) => packet.op === 2);
  assert.equal(identify?.d.intents, 0);
  assert.equal(identify?.d.presence.status, 'online');

  socket.emit('message', {
    data: JSON.stringify({
      op: 0,
      t: 'READY',
      s: 1,
      d: {
        session_id: 'session-1',
        resume_gateway_url: 'wss://gateway.discord.gg',
        user: { username: 'bot' },
      },
    }),
  });
  assert.equal(gateway.state, 'online');

  gateway.fatal = true;
  gateway.state = 'fatal';
  socket.readyState = MockWebSocket.CLOSED;
  gateway.socket = null;
  const restartResponse = await gateway.fetch(
    new Request('https://gateway.internal/ensure', { method: 'POST' }),
  );
  assert.equal(restartResponse.status, 200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gateway.fatal, false);
  assert.equal(requests.length, 2);

  gateway.socket = null;
  gateway.clearHeartbeatTimer();
  gateway.clearConnectionTimer();
  gateway.clearReconnectTimer();
  for (const pendingSocket of requests) pendingSocket.readyState = MockWebSocket.CLOSED;
});

test('Gateway restart discards an in-flight discovery response from the prior connection', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  const requests = [];
  let resolveFirstFetch;
  let fetchCount = 0;

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    readyState = MockWebSocket.CONNECTING;

    constructor(url) {
      this.url = String(url);
      requests.push(this);
    }

    close() {
      this.readyState = MockWebSocket.CLOSED;
    }

    addEventListener() {}
  }

  globalThis.WebSocket = MockWebSocket;
  globalThis.fetch = async () => {
    fetchCount += 1;
    if (fetchCount === 1) {
      return await new Promise((resolve) => {
        resolveFirstFetch = resolve;
      });
    }
    return Response.json({
      url: 'wss://gateway.discord.gg',
      session_start_limit: { remaining: 10 },
    });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWebSocket) Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    else delete globalThis.WebSocket;
  });

  const gateway = new DiscordGateway(
    {
      storage: {
        getAlarm: async () => 1,
        setAlarm: async () => {},
      },
    },
    { DISCORD_BOT_TOKEN: 'discord-token' },
  );

  const ensure = () =>
    gateway.fetch(new Request('https://gateway.internal/ensure', { method: 'POST' }));

  await ensure();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCount, 1);

  await ensure();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCount, 2);
  assert.equal(requests.length, 1);

  resolveFirstFetch(
    Response.json({
      url: 'wss://gateway.discord.gg',
      session_start_limit: { remaining: 10 },
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);

  gateway.socket = null;
  gateway.clearHeartbeatTimer();
  gateway.clearConnectionTimer();
  gateway.clearReconnectTimer();
  for (const socket of requests) socket.readyState = MockWebSocket.CLOSED;
});

test('configured-off status is authenticated without waking the DO and start is rejected', async () => {
  let lookups = 0;
  const env = {
    GATEWAY_PRESENCE_ENABLED: 'false',
    DISCORD_BOT_TOKEN: 'discord-token',
    GATEWAY_CONTROL_TOKEN: 'control-token',
    DISCORD_GATEWAY: {
      idFromName() {
        lookups += 1;
        throw new Error('disabled route must not wake DO');
      },
    },
  };
  const control = (path, method, token) =>
    gatewayWorker.fetch(
      new Request('https://gateway.example/' + path, {
        method,
        headers: { Authorization: 'Bearer ' + token },
      }),
      env,
    );
  assert.equal((await control('status', 'GET', 'wrong-token')).status, 401);
  assert.equal((await control('start', 'POST', 'wrong-token')).status, 401);
  const status = await control('status', 'GET', 'control-token');
  assert.equal(status.status, 200);
  assert.equal(status.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await status.json(), { state: 'disabled' });
  const start = await control('start', 'POST', 'control-token');
  assert.equal(start.status, 503);
  assert.deepEqual(await start.json(), { state: 'disabled' });
  env.GATEWAY_PRESENCE_ENABLED = 'typo';
  assert.equal((await control('start', 'POST', 'control-token')).status, 503);
  assert.equal(lookups, 0);
});

test('a pre-existing alarm cleans up an active socket, timers and recovery alarm', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  globalThis.WebSocket = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };
  globalThis.fetch = () => {
    assert.fail('disabled presence must not make a Discord request');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWebSocket) Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    else delete globalThis.WebSocket;
  });
  let alarmDeletes = 0;
  let alarmSets = 0;
  const env = { GATEWAY_PRESENCE_ENABLED: 'true', DISCORD_BOT_TOKEN: 'discord-token' };
  const gateway = new DiscordGateway(
    {
      storage: {
        deleteAlarm: async () => {
          alarmDeletes += 1;
        },
        setAlarm: async () => {
          alarmSets += 1;
        },
      },
    },
    env,
  );
  let closed = 0;
  const socket = {
    readyState: 1,
    close(code) {
      assert.equal(code, 1000);
      closed += 1;
      this.readyState = 3;
      gateway.handleClose(this, { code });
    },
  };
  gateway.socket = socket;
  gateway.state = 'online';
  gateway.sessionId = 'old-session';
  gateway.resumeGatewayUrl = 'wss://gateway.discord.gg';
  gateway.heartbeatTimer = setTimeout(() => assert.fail('heartbeat leaked'), 60_000);
  gateway.connectionTimer = setTimeout(() => assert.fail('connection timer leaked'), 60_000);
  gateway.reconnectTimer = setTimeout(() => assert.fail('reconnect timer leaked'), 60_000);
  env.GATEWAY_PRESENCE_ENABLED = 'false';
  await gateway.alarm();
  assert.equal(gateway.state, 'disabled');
  assert.equal(gateway.socket, null);
  assert.equal(gateway.sessionId, null);
  assert.equal(gateway.heartbeatTimer, null);
  assert.equal(gateway.connectionTimer, null);
  assert.equal(gateway.reconnectTimer, null);
  assert.equal(gateway.connectionGeneration, 1);
  assert.equal(closed, 1);
  assert.equal(alarmDeletes, 1);
  assert.equal(alarmSets, 0);
  gateway.connect();
  gateway.scheduleReconnect(false, 0);
  assert.equal(gateway.state, 'disabled');
  assert.equal(gateway.reconnectTimer, null);
});

test('disabled alarm fences pending discovery and explicit re-enable can start again', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  let resolveFirst;
  let firstSignal;
  let fetches = 0;
  let alarms = null;
  const sockets = [];
  const socketResponse = () =>
    Response.json({
      url: 'wss://gateway.discord.gg',
      session_start_limit: { remaining: 10 },
    });
  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = 0;
    constructor() {
      sockets.push(this);
    }
    close() {
      this.readyState = 3;
    }
    addEventListener() {}
  }
  globalThis.WebSocket = MockWebSocket;
  globalThis.fetch = (url, { signal }) => {
    assert.equal(url, 'https://discord.com/api/v10/gateway/bot');
    fetches += 1;
    if (fetches === 1) {
      firstSignal = signal;
      // Simulate an upstream implementation that delivers after cancellation.
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    }
    return Promise.resolve(socketResponse());
  };
  const env = { DISCORD_BOT_TOKEN: 'discord-token', GATEWAY_PRESENCE_ENABLED: 'true' };
  const gateway = new DiscordGateway(
    {
      storage: {
        getAlarm: async () => alarms,
        setAlarm: async (at) => {
          alarms = at;
        },
        deleteAlarm: async () => {
          alarms = null;
        },
      },
    },
    env,
  );
  t.after(() => {
    gateway.resetConnection('test cleanup', 'idle');
    globalThis.fetch = originalFetch;
    if (originalWebSocket) Object.defineProperty(globalThis, 'WebSocket', originalWebSocket);
    else delete globalThis.WebSocket;
  });
  const start = () =>
    gateway.fetch(new Request('https://gateway.internal/ensure', { method: 'POST' }));
  assert.equal((await start()).status, 200);
  assert.equal(fetches, 1);
  assert.ok(alarms);
  env.GATEWAY_PRESENCE_ENABLED = 'false';
  await gateway.alarm();
  assert.equal(firstSignal.aborted, true);
  assert.equal(alarms, null);
  assert.equal(gateway.state, 'disabled');
  assert.equal((await start()).status, 503);
  env.GATEWAY_PRESENCE_ENABLED = 'true';
  assert.equal((await start()).status, 200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetches, 2);
  assert.equal(sockets.length, 1);
  assert.ok(alarms);
  resolveFirst(socketResponse());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sockets.length, 1);
  assert.equal(gateway.socket, sockets[0]);
});

test('disable while an alarm setup awaits storage does not re-arm or connect', async () => {
  let resolveAlarm;
  const env = { DISCORD_BOT_TOKEN: 'discord-token', GATEWAY_PRESENCE_ENABLED: 'true' };
  let sets = 0;
  let deletes = 0;
  const gateway = new DiscordGateway(
    {
      storage: {
        getAlarm: () =>
          new Promise((resolve) => {
            resolveAlarm = resolve;
          }),
        setAlarm: async () => {
          sets += 1;
        },
        deleteAlarm: async () => {
          deletes += 1;
        },
      },
    },
    env,
  );
  gateway.connect = () => assert.fail('disabled presence must not connect');
  const pending = gateway.fetch(new Request('https://gateway.internal/status'));
  env.GATEWAY_PRESENCE_ENABLED = 'false';
  resolveAlarm(null);
  const response = await pending;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { state: 'disabled' });
  assert.equal(sets, 0);
  assert.equal(deletes, 1);
});

test('presence candidate cannot target the deployed Gateway through repository default ops paths', async () => {
  const config = JSON.parse(await readFile('workers/gateway/wrangler.jsonc', 'utf8'));
  assert.equal(config.name, 'event-community-gateway-presence-candidate');
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.vars.GATEWAY_PRESENCE_ENABLED, 'false');
  assert.equal(config.keep_vars, true);
  assert.equal(config.routes, undefined);
  assert.equal(config.route, undefined);
  const setup = await readFile('scripts/configure-discord-gateway-cloudflare.ps1', 'utf8');
  const executable = setup
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  assert.equal(executable.length, 2);
  assert.match(executable[0], /^\$ErrorActionPreference = 'Stop'$/);
  assert.match(executable[1], /^throw 'Gateway setup is blocked:/);
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(
    pkg.scripts['check:gateway'],
    'wrangler deploy --dry-run --config workers/gateway/wrangler.jsonc',
  );
});
