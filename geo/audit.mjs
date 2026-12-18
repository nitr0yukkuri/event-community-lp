// Conservative release audit for our generated, simple robots/sitemap policy.
// Not a general crawler emulator or indexing proof.
export function auditRobots(text, origin) {
  const lines = text
    .split(/\r?\n/)
    .map((x) => x.replace(/#.*$/, '').trim())
    .filter(Boolean);
  let wildcard = false,
    sitemap = false;
  const problems = [];
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i < 0) {
      problems.push('malformed directive');
      continue;
    }
    const key = line.slice(0, i).trim().toLowerCase(),
      value = line.slice(i + 1).trim();
    if (key === 'user-agent' && value === '*') wildcard = true;
    if (key === 'sitemap' && value === origin + '/sitemap.xml') sitemap = true;
    // Site policy deliberately has no path exclusions. Any nonempty Disallow
    // requires explicit operator review, even for unrelated bot groups.
    if (key === 'disallow' && value) problems.push('disallow requires review: ' + value);
    if (key === 'noindex') problems.push('unsupported noindex directive');
  }
  if (!wildcard) problems.push('missing wildcard group');
  if (!sitemap) problems.push('missing canonical sitemap');
  return problems;
}
export function auditSitemap(text, origin, required) {
  const problems = [],
    urls = [],
    seen = new Set();
  if (
    !/<urlset\b[^>]*xmlns=["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9["']/i.test(
      text,
    ) ||
    !/<\/urlset>\s*$/.test(text)
  )
    problems.push('unexpected sitemap structure');
  const entries = [...text.matchAll(/<url>([\s\S]*?)<\/url>/g)];
  for (const [, entry] of entries) {
    const matches = [...entry.matchAll(/<loc>([^<]+)<\/loc>/g)];
    if (matches.length !== 1) {
      problems.push('invalid loc');
      continue;
    }
    const loc = matches[0][1].replace(/&amp;/g, '&');
    try {
      const u = new URL(loc);
      if (
        u.origin !== origin ||
        u.username ||
        u.password ||
        u.pathname.startsWith('//') ||
        u.search ||
        u.hash ||
        u.href !== loc ||
        seen.has(loc)
      )
        throw Error();
      seen.add(loc);
      urls.push(u.pathname);
    } catch {
      problems.push('invalid or duplicate URL: ' + loc);
    }
  }
  if (entries.length !== [...text.matchAll(/<loc>/g)].length) problems.push('unexpected loc count');
  for (const path of required) if (!seen.has(origin + path)) problems.push('missing: ' + path);
  return { problems, paths: urls };
}
function attributes(tag) {
  const a = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
    a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
  return a;
}
export function auditHtml(text, headers, url) {
  text = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const problems = [],
    meta = [...text.matchAll(/<meta\b[^>]*>/gi)].map((m) => attributes(m[0])),
    links = [...text.matchAll(/<link\b[^>]*>/gi)].map((m) => attributes(m[0]));
  if (
    /\b(?:noindex|none)\b/i.test(headers.get('x-robots-tag') ?? '') ||
    meta.some(
      (m) =>
        /^(robots|googlebot|bingbot|oai-searchbot|perplexitybot)$/i.test(m.name ?? '') &&
        /\b(?:noindex|none)\b/i.test(m.content ?? ''),
    )
  )
    problems.push('noindex');
  const canonical = links.filter((l) =>
    (l.rel ?? '').toLowerCase().split(/\s+/).includes('canonical'),
  );
  if (canonical.length !== 1 || canonical[0].href !== url) problems.push('invalid canonical');
  if (!/<h1\b[^>]*>\s*[^<]/i.test(text)) problems.push('missing visible heading');
  return problems;
}

export function auditTarget(path, origin) {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\?#]/.test(path)
  )
    throw Error('invalid audit path');
  const u = new URL(path, origin);
  if (u.origin !== origin || u.username || u.password || u.pathname !== path)
    throw Error('invalid audit origin/path');
  return u;
}

// Guide routes are optional while guide indexing is gated. When a sitemap starts
// publishing guides, require the whole allowlisted set; never sample guides as events.
export function dynamicSitemapPaths(paths, staticPaths, guidePaths) {
  const nonDynamicPaths = new Set([...staticPaths, ...guidePaths]);
  return paths.filter((path) => !nonDynamicPaths.has(path));
}

export function missingPartialGuideRoutes(paths, guidePaths) {
  const listed = new Set(paths);
  if (!guidePaths.some((path) => listed.has(path))) return [];
  return guidePaths.filter((path) => !listed.has(path));
}
