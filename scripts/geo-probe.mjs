import { measurementOrigin } from '../geo/measure.mjs';
import { staticRoutes, guideRoutes } from '../shared/site/seo.mjs';
import {
  auditRobots,
  auditSitemap,
  auditHtml,
  auditTarget,
  dynamicSitemapPaths,
  missingPartialGuideRoutes,
} from '../geo/audit.mjs';
const origin = measurementOrigin(process.argv[2]);
let failed = 0;
async function get(path, limit = 2000000) {
  const r = await fetch(auditTarget(path, origin), {
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
    headers: { 'User-Agent': 'EventShare-operator-audit/1.1' },
  });
  if (!r.ok) throw Error('HTTP ' + r.status);
  const reader = r.body.getReader();
  let size = 0,
    text = '';
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw Error('response limit');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return { text, headers: r.headers };
}
function record(path, problems) {
  if (problems.length) failed++;
  console.log(JSON.stringify({ path, pass: !problems.length, problems }));
}
let dynamic = [];
let guideSitemapCount = null;
let guideCoverage = 'unavailable';
try {
  const r = await get('/robots.txt', 128000);
  record('/robots.txt', auditRobots(r.text, origin));
} catch (e) {
  record('/robots.txt', [e.message]);
}
try {
  const r = await get('/sitemap.xml');
  const a = auditSitemap(r.text, origin, staticRoutes);
  record('/sitemap.xml', a.problems);
  const listedGuides = a.paths.filter((path) => guideRoutes.includes(path));
  const missingGuides = missingPartialGuideRoutes(a.paths, guideRoutes);
  guideSitemapCount = listedGuides.length;
  guideCoverage = missingGuides.length
    ? 'partial'
    : guideSitemapCount === 0
      ? 'not-listed'
      : 'complete';
  if (missingGuides.length)
    record(
      '/sitemap.xml guide coverage',
      missingGuides.map((path) => 'missing: ' + path),
    );
  dynamic = dynamicSitemapPaths(a.paths, staticRoutes, guideRoutes);
} catch (e) {
  record('/sitemap.xml', [e.message]);
}
const sampled = dynamic.slice(0, 20);
for (const path of [...staticRoutes, ...sampled]) {
  try {
    const r = await get(path);
    record(path, [
      ...(!r.headers.get('content-type')?.toLowerCase().includes('text/html')
        ? ['unexpected content type']
        : []),
      ...auditHtml(r.text, r.headers, auditTarget(path, origin).href),
    ]);
  } catch (e) {
    record(path, [e.message]);
  }
}
console.log(
  JSON.stringify({
    dynamicSitemapCount: dynamic.length,
    dynamicChecked: sampled.length,
    guideSitemapCount,
    guideRoutesAvailable: guideRoutes.length,
    guideCoverage,
    note: 'HTTP audit only; verify actual bot logs, index status and revocation separately',
  }),
);
if (failed) process.exitCode = 1;
