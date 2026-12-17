import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
const routes = [
  ['/events/', 'text/html'],
  ['/api/events', 'application/json'],
  ['/scholarships/', 'text/html'],
];
const percentile = (samples, p) =>
  samples.length
    ? Math.round([...samples].sort((a, b) => a - b)[Math.ceil(p * samples.length) - 1])
    : null;
export async function probe(
  origin,
  {
    request = fetch,
    pause = (ms) => new Promise((r) => setTimeout(r, ms)),
    clock = () => performance.now(),
    count = 10,
  } = {},
) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin)
    throw Error('Provide an exact HTTPS origin you own and are authorized to probe');
  const results = [];
  let stopped = false;
  for (const [path, expected] of routes) {
    const samples = [],
      success = [],
      statuses = {};
    let bytes = 0;
    for (let i = 0; i < count; i++) {
      const started = clock();
      let status = 'error',
        n = 0;
      try {
        const r = await request(origin + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        });
        status = String(r.status);
        if (r.status === 200 && !r.headers.get('content-type')?.toLowerCase().startsWith(expected))
          status = 'invalid_content_type';
        const reader = r.body?.getReader();
        if (reader) {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              n += value.byteLength;
              if (n > 1048576) {
                await reader.cancel();
                status = 'too_large';
                break;
              }
            }
          } finally {
            reader.releaseLock();
          }
        }
        if (status === '200' && n === 0) status = 'empty_body';
      } catch (error) {
        status = ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'error';
      }
      bytes += n;
      const duration = clock() - started;
      samples.push(duration);
      if (status === '200') success.push(duration);
      statuses[status] = (statuses[status] ?? 0) + 1;
      if (status === '429' || status === '503') {
        stopped = true;
        break;
      }
      if (i + 1 < count) await pause(250);
    }
    results.push({
      path,
      requests: samples.length,
      successful: success.length,
      p50_ms: percentile(samples, 0.5),
      p95_ms: percentile(samples, 0.95),
      success_p50_ms: percentile(success, 0.5),
      success_p95_ms: percentile(success, 0.95),
      statuses,
      response_bytes: bytes,
    });
    if (stopped) break;
  }
  return {
    origin,
    measured_at: new Date().toISOString(),
    mode: 'sequential HTTP smoke probe; not load or cost evidence',
    ok:
      !stopped &&
      results.length === routes.length &&
      results.every((x) => x.requests === count && x.successful === count),
    results,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await probe(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
