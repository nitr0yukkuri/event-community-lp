// Shared operator client. Credentials are held server-side, never in browser JS.
export function editorConfig(env = process.env) {
  const origin = env.EDITOR_ORIGIN,
    token = env.EDITOR_TOKEN,
    url = new URL(origin);
  if (
    url.protocol !== 'https:' ||
    url.origin !== origin ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(token ?? '')
  )
    throw Error('Invalid editor configuration');
  const id = env.CF_ACCESS_CLIENT_ID,
    secret = env.CF_ACCESS_CLIENT_SECRET;
  if (Boolean(id) !== Boolean(secret)) throw Error('Both Access service credentials are required');
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
    ...(id ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {}),
  };
  return { origin, headers };
}
export async function editorRequest(config, body, request = fetch) {
  if (Buffer.byteLength(body) > 65536) throw Error('Input too large');
  JSON.parse(body);
  const res = await request(config.origin + '/editor', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: config.headers,
    body,
  });
  if (!res.headers.get('content-type')?.includes('application/json'))
    return {
      status: res.status >= 400 ? res.status : 502,
      body: JSON.stringify({ ok: false, error: 'Editor returned no JSON' }),
    };
  const reader = res.body?.getReader();
  if (!reader) throw Error('Missing response');
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 262144) {
        await reader.cancel();
        throw Error('Response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8');
  JSON.parse(text);
  return { status: res.status, body: text };
}
