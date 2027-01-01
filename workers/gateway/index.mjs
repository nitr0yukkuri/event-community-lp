const gatewayBotEndpoint = 'https://discord.com/api/v10/gateway/bot';
const fatalCloseCodes = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
const nonResumableCloseCodes = new Set([1000, 1001, 4007, 4009, ...fatalCloseCodes]);
const onlinePresence = { since: null, activities: [], status: 'online', afk: false };
const startAlarmDelay = 5 * 60 * 1000;
const connectionTimeoutDelay = 30 * 1000;
const encoder = new TextEncoder();
// Old deployments with no setting retain their behavior; the checked-in config
// explicitly opts out. Unexpected configured values also fail closed.
const presenceEnabled = (env) =>
  env.GATEWAY_PRESENCE_ENABLED === undefined || env.GATEWAY_PRESENCE_ENABLED === 'true';
const disabledResponse = (isStart) =>
  Response.json(
    { state: 'disabled' },
    {
      status: isStart ? 503 : 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );

async function matchesSecret(candidate, expected) {
  if (!candidate || !expected) return false;
  const [candidateHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const left = new Uint8Array(candidateHash);
  const right = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export class DiscordGateway {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.socket = null;
    this.connectionInProgress = false;
    this.connectionGeneration = 0;
    this.connectionAbort = null;
    this.sessionId = null;
    this.sequence = null;
    this.resumeGatewayUrl = null;
    this.heartbeatInterval = 0;
    this.heartbeatTimer = null;
    this.connectionTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.resumeNextConnection = false;
    this.heartbeatAcknowledged = true;
    this.fatal = false;
    this.state = presenceEnabled(env) ? 'idle' : 'disabled';
  }

  async fetch(request) {
    const url = new URL(request.url);
    const isEnsure = request.method === 'POST' && url.pathname === '/ensure';
    const isStatus = request.method === 'GET' && url.pathname === '/status';
    if (!isEnsure && !isStatus) {
      return new Response('Not Found', { status: 404 });
    }

    if (!presenceEnabled(this.env)) {
      await this.stopPresence();
      return disabledResponse(isEnsure);
    }

    if (!this.env.DISCORD_BOT_TOKEN) {
      this.state = 'missing_secret';
      return Response.json(
        { state: this.state },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const alarm = await this.ctx.storage.getAlarm();
    if (!presenceEnabled(this.env)) {
      await this.stopPresence();
      return disabledResponse(isEnsure);
    }
    if (alarm === null) {
      await this.ctx.storage.setAlarm(Date.now() + startAlarmDelay);
    }
    if (!presenceEnabled(this.env)) {
      await this.stopPresence();
      return disabledResponse(isEnsure);
    }
    if (isEnsure) this.restart();
    if (!this.fatal && !this.isSocketActive()) this.connect();
    return Response.json({ state: this.state }, { headers: { 'Cache-Control': 'no-store' } });
  }

  restart() {
    this.resetConnection('Gateway restart requested', 'idle');
  }

  async stopPresence() {
    this.resetConnection('Gateway presence disabled', 'disabled');
    // This is called by a previously persisted alarm as well as a disabled
    // internal invocation. Do not re-arm. No persistent user/session data changes.
    await this.ctx.storage.deleteAlarm();
    this.log('presence_disabled_alarm_deleted');
  }

  resetConnection(reason, state) {
    this.connectionGeneration += 1;
    this.connectionAbort?.abort();
    this.connectionAbort = null;
    this.connectionInProgress = false;
    this.fatal = false;
    this.clearReconnectTimer();
    this.clearHeartbeatTimer();
    this.clearConnectionTimer();
    this.clearSession();
    this.reconnectAttempt = 0;
    this.state = state;
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      try {
        socket.close(1000, reason);
      } catch {
        this.log('restart_socket_close_failed');
      }
    }
  }

  async alarm() {
    if (!presenceEnabled(this.env)) {
      await this.stopPresence();
      return;
    }
    if (!this.env.DISCORD_BOT_TOKEN) {
      this.state = 'missing_secret';
    } else if (!this.fatal && !this.isSocketActive()) {
      this.connect();
    }
    await this.ctx.storage.setAlarm(Date.now() + startAlarmDelay);
    if (!presenceEnabled(this.env)) await this.stopPresence();
  }

  isSocketActive() {
    return (
      this.socket?.readyState === WebSocket.CONNECTING ||
      this.socket?.readyState === WebSocket.OPEN ||
      this.socket?.readyState === WebSocket.CLOSING
    );
  }

  log(message) {
    console.log('discord_gateway', message);
  }

  send(op, data) {
    if (!presenceEnabled(this.env) || this.socket?.readyState !== WebSocket.OPEN) return false;
    try {
      this.socket.send(JSON.stringify({ op, d: data }));
      return true;
    } catch {
      this.log('send_failed');
      this.socket.close(4000, 'send failed');
      return false;
    }
  }

  connect() {
    if (
      !presenceEnabled(this.env) ||
      this.fatal ||
      this.connectionInProgress ||
      this.reconnectTimer ||
      this.isSocketActive()
    )
      return;
    this.clearHeartbeatTimer();
    this.connectionGeneration += 1;
    const generation = this.connectionGeneration;
    this.connectionInProgress = true;
    this.connectionAbort = new AbortController();
    const signal = this.connectionAbort.signal;
    this.state = 'connecting';

    const resuming = this.resumeNextConnection && Boolean(this.sessionId && this.resumeGatewayUrl);
    this.resumeNextConnection = false;
    void this.openSocket(resuming, generation, signal);
  }

  async openSocket(resuming, generation, signal) {
    const current = () =>
      presenceEnabled(this.env) && generation === this.connectionGeneration && !signal.aborted;
    try {
      if (!current()) return;
      let baseUrl = this.resumeGatewayUrl;
      if (!resuming) {
        const response = await fetch(gatewayBotEndpoint, {
          headers: { Authorization: `Bot ${this.env.DISCORD_BOT_TOKEN}` },
          signal,
        });
        if (!current()) return;
        if (response.status === 401 || response.status === 403) {
          this.fatal = true;
          this.state = 'fatal';
          this.log(`gateway_api_rejected_${response.status}`);
          return;
        }
        if (!response.ok) {
          this.state = response.status === 429 ? 'rate_limited' : 'disconnected';
          this.log(`gateway_api_http_${response.status}`);
          const retryAfter = Number(response.headers.get('retry-after'));
          let retryDelay;
          if (response.status === 429) {
            if (Number.isFinite(retryAfter) && retryAfter > 0) {
              retryDelay = Math.ceil(retryAfter * 1000) + 250;
            } else {
              try {
                const limit = await response.json();
                if (Number.isFinite(limit.retry_after) && limit.retry_after > 0) {
                  retryDelay = Math.ceil(limit.retry_after * 1000) + 250;
                }
              } catch {
                retryDelay = undefined;
              }
            }
          }
          if (!current()) return;
          this.scheduleReconnect(Boolean(this.sessionId && this.resumeGatewayUrl), retryDelay);
          return;
        }
        const gateway = await response.json();
        if (!current()) return;
        if (typeof gateway.url !== 'string') throw new Error('Gateway URL missing');
        const remainingIdentifies = gateway.session_start_limit?.remaining;
        if (Number.isFinite(remainingIdentifies) && remainingIdentifies <= 0) {
          const resetAfter = gateway.session_start_limit?.reset_after;
          const retryDelay = Number.isFinite(resetAfter)
            ? Math.max(1000, Math.min(resetAfter + 1000, 24 * 60 * 60 * 1000))
            : 60 * 1000;
          this.state = 'rate_limited';
          this.log('identify_limit_wait');
          this.scheduleReconnect(false, retryDelay);
          return;
        }
        baseUrl = gateway.url;
      }

      if (!current() || this.fatal) return;
      const url = new URL(baseUrl);
      url.searchParams.set('v', '10');
      url.searchParams.set('encoding', 'json');
      const socket = new WebSocket(url);
      this.socket = socket;
      this.connectionTimer = setTimeout(() => {
        this.connectionTimer = null;
        if (this.socket === socket && socket.readyState === WebSocket.CONNECTING) {
          this.log('connection_timeout');
          this.socket = null;
          this.state = 'disconnected';
          socket.close(4000, 'Gateway connection timed out');
          this.scheduleReconnect(Boolean(this.sessionId && this.resumeGatewayUrl));
        }
      }, connectionTimeoutDelay);

      socket.addEventListener('open', () => {
        if (this.socket !== socket) return;
        this.clearConnectionTimer();
        this.state = 'connected';
        this.log('connected');
      });

      socket.addEventListener('message', (event) => {
        if (this.socket === socket) this.handleMessage(socket, event.data, resuming);
      });

      socket.addEventListener('error', () => {
        if (this.socket === socket) this.log('connection_error');
      });

      socket.addEventListener('close', (event) => {
        if (this.socket === socket) this.handleClose(socket, event);
      });
    } catch {
      if (current() && !this.fatal) {
        this.state = 'disconnected';
        this.log('connect_failed');
        this.scheduleReconnect(Boolean(this.sessionId && this.resumeGatewayUrl));
      }
    } finally {
      if (generation === this.connectionGeneration) {
        this.connectionInProgress = false;
        this.connectionAbort = null;
      }
    }
  }

  handleMessage(socket, raw, resuming) {
    if (!presenceEnabled(this.env) || this.socket !== socket) return;
    let packet;
    try {
      packet = JSON.parse(String(raw));
    } catch {
      this.log('invalid_packet');
      socket.close(4000, 'invalid Gateway packet');
      return;
    }

    if (packet.s !== null && packet.s !== undefined) this.sequence = packet.s;

    switch (packet.op) {
      case 1:
        this.sendHeartbeat();
        break;
      case 7:
        this.resumeNextConnection = Boolean(this.sessionId && this.resumeGatewayUrl);
        socket.close(4000, 'Discord requested reconnect');
        break;
      case 9: {
        const canResume = packet.d === true && Boolean(this.sessionId && this.resumeGatewayUrl);
        if (!canResume) this.clearSession();
        this.resumeNextConnection = canResume;
        const delay = 1000 + Math.floor(Math.random() * 4000);
        socket.close(4000, 'invalid Gateway session');
        this.scheduleReconnect(canResume, delay);
        break;
      }
      case 10: {
        const interval = packet.d?.heartbeat_interval;
        if (!Number.isFinite(interval) || interval <= 0) {
          this.log('invalid_heartbeat_interval');
          socket.close(4000, 'invalid heartbeat interval');
          return;
        }
        this.startHeartbeats(interval);
        if (resuming) {
          this.send(6, {
            token: this.env.DISCORD_BOT_TOKEN,
            session_id: this.sessionId,
            seq: this.sequence,
          });
        } else {
          this.send(2, {
            token: this.env.DISCORD_BOT_TOKEN,
            intents: 0,
            properties: {
              os: 'cloudflare-workers',
              browser: 'event-community-gateway',
              device: 'event-community-gateway',
            },
            presence: onlinePresence,
          });
        }
        break;
      }
      case 11:
        this.heartbeatAcknowledged = true;
        break;
      case 0:
        if (packet.t === 'READY') {
          this.sessionId = packet.d?.session_id ?? null;
          this.resumeGatewayUrl = packet.d?.resume_gateway_url ?? null;
          this.reconnectAttempt = 0;
          this.state = 'online';
          this.send(3, onlinePresence);
          this.log(`online_as_${packet.d?.user?.username ?? 'discord_bot'}`);
        } else if (packet.t === 'RESUMED') {
          this.reconnectAttempt = 0;
          this.state = 'online';
          this.log('session_resumed');
        }
        break;
      default:
        break;
    }
  }

  startHeartbeats(interval) {
    this.heartbeatInterval = interval;
    this.heartbeatAcknowledged = true;
    this.scheduleHeartbeat(Math.floor(Math.random() * interval));
  }

  scheduleHeartbeat(delay) {
    this.clearHeartbeatTimer();
    if (!presenceEnabled(this.env)) return;
    const generation = this.connectionGeneration;
    this.heartbeatTimer = setTimeout(() => {
      if (generation !== this.connectionGeneration || !presenceEnabled(this.env)) return;
      this.heartbeatTimer = null;
      this.sendHeartbeat();
      if (this.socket?.readyState === WebSocket.OPEN)
        this.scheduleHeartbeat(this.heartbeatInterval);
    }, delay);
  }

  sendHeartbeat() {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    if (!this.heartbeatAcknowledged) {
      this.log('heartbeat_ack_missed');
      this.socket.close(4000, 'missed heartbeat acknowledgement');
      return;
    }
    this.heartbeatAcknowledged = false;
    this.send(1, this.sequence);
  }

  handleClose(socket, event) {
    if (this.socket !== socket) return;
    this.socket = null;
    this.clearConnectionTimer();
    this.clearHeartbeatTimer();
    const code = Number(event.code);
    this.log(`disconnected_${code}`);

    if (fatalCloseCodes.has(code)) {
      this.fatal = true;
      this.state = 'fatal';
      this.clearReconnectTimer();
      this.log('gateway_rejected_token_or_configuration');
      return;
    }

    const shouldResume =
      !nonResumableCloseCodes.has(code) && Boolean(this.sessionId && this.resumeGatewayUrl);
    if (nonResumableCloseCodes.has(code)) this.clearSession();
    this.state = 'disconnected';
    this.scheduleReconnect(
      Boolean(
        (this.resumeNextConnection || shouldResume) && this.sessionId && this.resumeGatewayUrl,
      ),
    );
  }

  scheduleReconnect(shouldResume, delay) {
    if (!presenceEnabled(this.env) || this.fatal || this.reconnectTimer) return;
    this.resumeNextConnection = shouldResume && Boolean(this.sessionId && this.resumeGatewayUrl);
    const baseDelay = delay ?? Math.min(1000 * 2 ** this.reconnectAttempt, 30000);
    const backoff =
      delay === undefined ? Math.floor(baseDelay * (0.75 + Math.random() * 0.5)) : delay;
    this.reconnectAttempt += 1;
    this.log(`reconnect_in_${Math.ceil(backoff / 1000)}s`);
    const generation = this.connectionGeneration;
    this.reconnectTimer = setTimeout(() => {
      if (generation !== this.connectionGeneration || !presenceEnabled(this.env)) return;
      this.reconnectTimer = null;
      this.connect();
    }, backoff);
  }

  clearSession() {
    this.sessionId = null;
    this.resumeGatewayUrl = null;
    this.sequence = null;
    this.resumeNextConnection = false;
  }

  clearHeartbeatTimer() {
    if (this.heartbeatTimer !== null) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  clearConnectionTimer() {
    if (this.connectionTimer !== null) clearTimeout(this.connectionTimer);
    this.connectionTimer = null;
  }

  clearReconnectTimer() {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/start' && url.pathname !== '/status')
      return new Response('Not Found', { status: 404 });
    const isStart = url.pathname === '/start';
    if ((isStart && request.method !== 'POST') || (!isStart && request.method !== 'GET')) {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: isStart ? 'POST' : 'GET' },
      });
    }
    if (!env.DISCORD_BOT_TOKEN || !env.GATEWAY_CONTROL_TOKEN) {
      return Response.json(
        { error: 'gateway secrets are not configured' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const authorization = request.headers.get('authorization') ?? '';
    if (
      !authorization.startsWith('Bearer ') ||
      !(await matchesSecret(authorization.slice(7), env.GATEWAY_CONTROL_TOKEN))
    ) {
      return Response.json(
        { error: 'unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // Keep auth before exposing state. In disabled mode even status does not
    // wake the Durable Object or recreate its recovery alarm.
    if (!presenceEnabled(env)) return disabledResponse(isStart);

    const id = env.DISCORD_GATEWAY.idFromName('event-publisher-gateway');
    const gateway = env.DISCORD_GATEWAY.get(id);
    return gateway.fetch(
      isStart ? 'https://gateway.internal/ensure' : 'https://gateway.internal/status',
      { method: isStart ? 'POST' : 'GET' },
    );
  },
};
