
scripts/discord-presence.mjs 84ms
FORMAT_DISCORD_PRESENCE_START
import process from 'node:process';

const token = process.env.DISCORD_BOT_TOKEN;
delete process.env.DISCORD_BOT_TOKEN;

if (!token) {
  console.error('DISCORD_BOT_TOKEN is missing. Start this through start-discord-presence.ps1.');
  process.exit(1);
}

const gatewayUrl = 'wss://gateway.discord.gg/?v=10&encoding=json';
const fatalCloseCodes = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
const nonResumableCloseCodes = new Set([1000, 1001, 4007, 4009, ...fatalCloseCodes]);

let socket;
let sequence = null;
let sessionId = null;
let resumeGatewayUrl = null;
let heartbeatInterval = 0;
let heartbeatTimeout;
let heartbeatTicker;
let reconnectTimeout;
let reconnectAttempt = 0;
let resumeNextConnection = false;
let heartbeatAcknowledged = true;
let stopping = false;

function log(message) {
  console.log(`[${new Date().toLocaleTimeString()}] ${message}`);
}

function clearTimers() {
  clearTimeout(heartbeatTimeout);
  clearInterval(heartbeatTicker);
  clearTimeout(reconnectTimeout);
  heartbeatTimeout = undefined;
  heartbeatTicker = undefined;
  reconnectTimeout = undefined;
}

function send(op, data) {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify({ op, d: data }));
  return true;
}

function sendHeartbeat() {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (!heartbeatAcknowledged) {
    log('Heartbeat acknowledgement missed; reconnecting.');
    socket.close(4000, 'missed heartbeat acknowledgement');
    return;
  }
  heartbeatAcknowledged = false;
  send(1, sequence);
}

function startHeartbeats(interval) {
  heartbeatInterval = interval;
  heartbeatAcknowledged = true;
  heartbeatTimeout = setTimeout(
    () => {
      sendHeartbeat();
      heartbeatTicker = setInterval(sendHeartbeat, heartbeatInterval);
    },
    Math.floor(Math.random() * heartbeatInterval),
  );
}

function scheduleReconnect(shouldResume, delay) {
  if (stopping || reconnectTimeout) return;
  resumeNextConnection = shouldResume && Boolean(sessionId && resumeGatewayUrl);
  const backoff = delay ?? Math.min(1000 * 2 ** reconnectAttempt, 30000);
  reconnectAttempt += 1;
  log(`Reconnecting in ${Math.ceil(backoff / 1000)}s${resumeNextConnection ? ' (resume)' : ''}.`);
  reconnectTimeout = setTimeout(() => {
    reconnectTimeout = undefined;
    connect();
  }, backoff);
}

function connect() {
  if (stopping) return;
  const resuming = resumeNextConnection && Boolean(sessionId && resumeGatewayUrl);
  resumeNextConnection = false;
  const url = new URL(resuming ? resumeGatewayUrl : gatewayUrl);
  url.searchParams.set('v', '10');
  url.searchParams.set('encoding', 'json');
  socket = new WebSocket(url);

  socket.addEventListener('open', () => {
    log('Connected to Discord Gateway.');
  });

  socket.addEventListener('message', (event) => {
    let packet;
    try {
      packet = JSON.parse(String(event.data));
    } catch {
      log('Received an unreadable Gateway packet; reconnecting.');
      socket.close(4000, 'invalid gateway packet');
      return;
    }

    if (packet.s !== null && packet.s !== undefined) sequence = packet.s;

    switch (packet.op) {
      case 1:
        sendHeartbeat();
        break;
      case 7:
        resumeNextConnection = Boolean(sessionId && resumeGatewayUrl);
        socket.close(4000, 'Discord requested reconnect');
        break;
      case 9: {
        const canResume = packet.d === true && Boolean(sessionId && resumeGatewayUrl);
        if (!canResume) {
          sessionId = null;
          resumeGatewayUrl = null;
          sequence = null;
        }
        const delay = 1000 + Math.floor(Math.random() * 4000);
        resumeNextConnection = canResume;
        socket.close(4000, 'invalid Gateway session');
        scheduleReconnect(canResume, delay);
        break;
      }
      case 10: {
        const interval = packet.d?.heartbeat_interval;
        if (!Number.isFinite(interval) || interval <= 0) {
          log('Discord returned an invalid heartbeat interval.');
          socket.close(4000, 'invalid heartbeat interval');
          return;
        }
        startHeartbeats(interval);
        if (resuming) {
          send(6, { token, session_id: sessionId, seq: sequence });
        } else {
          send(2, {
            token,
            intents: 0,
            properties: {
              os: process.platform,
              browser: 'event-publisher-presence',
              device: 'event-publisher-presence',
            },
            presence: { since: null, activities: [], status: 'online', afk: false },
          });
        }
        break;
      }
      case 11:
        heartbeatAcknowledged = true;
        break;
      case 0:
        if (packet.t === 'READY') {
          sessionId = packet.d?.session_id ?? null;
          resumeGatewayUrl = packet.d?.resume_gateway_url ?? null;
          reconnectAttempt = 0;
          send(3, { since: null, activities: [], status: 'online', afk: false });
          log(`Online as ${packet.d?.user?.username ?? 'Discord bot'}. Keep this window open.`);
        } else if (packet.t === 'RESUMED') {
          reconnectAttempt = 0;
          log('Gateway session resumed; bot remains online.');
        }
        break;
      default:
        break;
    }
  });

  socket.addEventListener('error', () => {
    log('Gateway connection error.');
  });

  socket.addEventListener('close', (event) => {
    clearTimeout(heartbeatTimeout);
    clearInterval(heartbeatTicker);
    heartbeatTimeout = undefined;
    heartbeatTicker = undefined;
    if (stopping) return;

    const code = Number(event.code);
    log(`Gateway disconnected (code ${code}).`);
    if (fatalCloseCodes.has(code)) {
      stopping = true;
      clearTimers();
      console.error(
        'Discord rejected the bot token or Gateway settings. Check the token and app configuration.',
      );
      process.exitCode = 1;
      return;
    }

    if (nonResumableCloseCodes.has(code)) {
      sessionId = null;
      resumeGatewayUrl = null;
      sequence = null;
    }
    scheduleReconnect(Boolean(sessionId && resumeGatewayUrl));
  });
}

function stop(signal) {
  if (stopping) return;
  stopping = true;
  clearTimers();
  log(`Stopping (${signal}).`);
  if (socket?.readyState === WebSocket.OPEN) socket.close(1000, 'local process stopped');
  else process.exit(0);
}

process.once('SIGINT', () => stop('Ctrl+C'));
process.once('SIGTERM', () => stop('SIGTERM'));

log('Starting the local Discord presence connection.');
connect();
