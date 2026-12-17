import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { editorConfig, editorRequest } from './editor-client.mjs';
import { editorPage as page } from './editor-page.mjs';
export function createEditorUI({
  config,
  port = 8789,
  request = editorRequest,
  csrf = randomBytes(32).toString('hex'),
}) {
  const host = '127.0.0.1:' + port,
    origin = 'http://' + host;
  return createServer({ requestTimeout: 20000, headersTimeout: 5000 }, async (req, res) => {
    const nonce = randomBytes(18).toString('base64');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'nonce-" +
        nonce +
        "'; style-src 'nonce-" +
        nonce +
        "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers.host !== host || req.headers['sec-fetch-site'] === 'cross-site')
      return send(403, { error: 'Forbidden' });
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page(nonce, csrf));
    }
    if (req.method !== 'POST' || req.url !== '/command') return send(404, { error: 'Not found' });
    if (
      req.headers.origin !== origin ||
      req.headers['x-editor-csrf'] !== csrf ||
      req.headers['content-type'] !== 'application/json'
    )
      return send(403, { error: 'Forbidden' });
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return send(413, { error: 'Too large' });
        chunks.push(chunk);
      }
      const r = await request(config, Buffer.concat(chunks));
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(r.body);
    } catch {
      return send(502, { error: 'Editor request failed' });
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = 8789;
  createEditorUI({ config: editorConfig(), port }).listen(port, '127.0.0.1', () =>
    console.log('Open http://127.0.0.1:' + port + '; Ctrl+C to stop.'),
  );
}
