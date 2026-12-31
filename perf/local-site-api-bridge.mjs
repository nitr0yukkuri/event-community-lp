// Local synthetic HTTP bridge only. Never install these headers on the Site Worker.
export function createLocalSiteBridge({ workerEnv, handleWeb, now = () => performance.now() }) {
  const internalOrigin = new URL(workerEnv.PUBLIC_SITE_URL).origin;
  return async function bridge(incoming, outgoing) {
    try {
      const requestMetricsEnabled =
        workerEnv.PERF_METRICS === 'true' &&
        String(incoming.headers['x-perf-metrics'] || '').toLowerCase() === 'true';
      // No clock reads or bridge measurements on the normal capacity-test path.
      const bridgeStartedAt = requestMetricsEnabled ? now() : null;
      const requestUrl = new URL(incoming.url || '/', internalOrigin);
      const request = new Request(requestUrl, {
        method: 'GET',
        headers: { accept: String(incoming.headers.accept || '*/*') },
      });
      const requestEnv = requestMetricsEnabled ? workerEnv : { ...workerEnv, PERF_METRICS: '' };
      let perfRecord;
      const response = await handleWeb(request, requestEnv, (line) => {
        if (!requestMetricsEnabled) return;
        try {
          perfRecord = JSON.parse(line);
        } catch {}
      });

      if (!requestMetricsEnabled) {
        // Preserve the existing response path, including a single body materialization.
        outgoing.statusCode = response.status;
        for (const [name, value] of response.headers) outgoing.setHeader(name, value);
        outgoing.end(Buffer.from(await response.arrayBuffer()));
        return;
      }

      const bodyReadStartedAt = now();
      const body = Buffer.from(await response.arrayBuffer());
      const bodyReadMs = now() - bodyReadStartedAt;
      outgoing.statusCode = response.status;
      for (const [name, value] of response.headers) outgoing.setHeader(name, value);
      if (perfRecord) {
        outgoing.setHeader('X-Perf-Worker-Duration-Ms', String(perfRecord.duration_ms));
        outgoing.setHeader('X-Perf-Db-Duration-Ms', String(perfRecord.db_duration_ms));
        outgoing.setHeader('X-Perf-Db-Calls', String(perfRecord.db_calls));
        outgoing.setHeader('X-Perf-Db-Rows-Read', String(perfRecord.db_rows_read));
        outgoing.setHeader('X-Perf-Db-Metadata-Complete', String(perfRecord.db_metadata_complete));
        outgoing.setHeader('X-Perf-Bridge-Body-Read-Ms', String(bodyReadMs));
        outgoing.setHeader('X-Perf-Response-Bytes', String(body.byteLength));
        outgoing.setHeader('X-Perf-Bridge-Processing-Ms', String(now() - bridgeStartedAt));
      }
      outgoing.end(body);
    } catch {
      outgoing.statusCode = 500;
      outgoing.end('Local synthetic API error');
    }
  };
}
