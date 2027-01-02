// Generate a CSP for the final static artifact, not the Astro source.
// Cloudflare's _headers applies only to static asset responses.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

export function staticHeaders(directory) {
  const scripts = new Set();
  const styles = new Set();
  let ga4 = false;
  const files = readdirSync(directory, { recursive: true }).filter((file) =>
    file.endsWith('.html'),
  );
  if (
    !files.includes('index.html') ||
    !files.includes('404.html') ||
    !files.includes('offline.html')
  )
    throw new Error('Static HTML artifact incomplete');
  const hash = (node) =>
    "'sha256-" +
    createHash('sha256')
      .update(node.childNodes.map((child) => child.value ?? '').join(''))
      .digest('base64') +
    "'";
  for (const file of files) {
    const visit = (node) => {
      const attrs = new Map(node.attrs?.map(({ name, value }) => [name, value]));
      for (const key of attrs.keys()) {
        if (key === 'style' || key.startsWith('on'))
          throw new Error('Inline attribute requires explicit CSP review: ' + file + ' ' + key);
      }
      if (node.tagName === 'script') {
        if (attrs.get('src') === '/site-analytics.js' && attrs.has('data-ga4-id')) ga4 = true;
        // JSON-LD is inert data, not executable JS. Preserve it unchanged.
        if (!attrs.has('src') && attrs.get('type') !== 'application/ld+json')
          scripts.add(hash(node));
      } else if (node.tagName === 'style') {
        styles.add(hash(node));
      }
      node.childNodes?.forEach(visit);
    };
    visit(parse(readFileSync(resolve(directory, file), 'utf8')));
  }
  // Cloudflare may inject its Web Analytics beacon at the edge, independent
  // of the build-time token. Restrict it to the documented script/collector.
  const analyticsScripts = ['https://static.cloudflareinsights.com'];
  const analyticsConnect = ['https://cloudflareinsights.com'];
  const analyticsImages = [];
  if (ga4) {
    analyticsScripts.push('https://www.googletagmanager.com');
    // Preserve the Site Worker's known measurement hosts, including the
    // analytics.google.com apex. Keep the already-permitted tag origin for
    // static measurement requests; do not add a general Google-domain wildcard.
    const ga4Endpoints = [
      'https://www.google-analytics.com',
      'https://region1.google-analytics.com',
      'https://www.googletagmanager.com',
    ];
    analyticsConnect.push(...ga4Endpoints, 'https://analytics.google.com');
    analyticsImages.push(...ga4Endpoints);
  }
  const directive = (name, ...values) => [name, ...values].join(' ');
  const csp = [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
    directive('script-src', "'self'", ...[...scripts].sort(), ...analyticsScripts),
    directive('style-src', "'self'", ...[...styles].sort()),
    "script-src-attr 'none'",
    "style-src-attr 'none'",
    directive('img-src', "'self'", ...analyticsImages),
    directive('connect-src', "'self'", ...analyticsConnect),
    "font-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join('; ');
  const lines = [
    '/*',
    '  Content-Security-Policy: ' + csp,
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
  ];
  if (lines.some((line) => line.length > 2000))
    throw new Error('Cloudflare static header line exceeds 2000 characters; review policy');
  return lines.join('\n') + '\n';
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  writeFileSync(resolve('dist', '_headers'), staticHeaders(resolve('dist')));
}
