import assert from 'node:assert/strict';
import test from 'node:test';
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
