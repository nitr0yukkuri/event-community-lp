import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const enabledText = process.env.MCP_STAGING_ENABLED;
const rawOrigin = process.env.MCP_PUBLIC_ORIGIN;
if (enabledText !== 'true' && enabledText !== 'false') {
  throw new Error('MCP_STAGING_ENABLED must be true or false.');
}
const origin = new URL(rawOrigin ?? '');
if (origin.protocol !== 'https:' || !origin.hostname.endsWith('.workers.dev')) {
  throw new Error('MCP staging smoke test requires the configured HTTPS workers.dev origin.');
}
const endpoint = new URL('/mcp', origin);

if (enabledText === 'false') {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(response.status, 404, 'disabled MCP endpoint must fail closed with 404');
  console.log(JSON.stringify({ enabled: false, status: response.status, toolCalls: 0 }));
} else {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const httpSamples = [];
  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: async (input, init) => {
      const started = performance.now();
      const response = await fetch(input, init);
      const elapsedMs = Math.round(performance.now() - started);
      const responseBytes = (await response.clone().arrayBuffer()).byteLength;
      httpSamples.push({ status: response.status, elapsedMs, responseBytes });
      return response;
    },
  });
  const client = new Client({ name: 'event-share-mcp-staging-smoke', version: '1.0.0' });
  const callSamples = [];

  async function callTool(name, args = {}) {
    const started = performance.now();
    const result = await client.callTool({ name, arguments: args });
    const elapsedMs = Math.round(performance.now() - started);
    if (result.isError) throw new Error('MCP staging tool call failed: ' + name);
    callSamples.push({ name, elapsedMs });
    return result.structuredContent;
  }

  function percentile(values, percentileValue) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1)];
  }

  try {
    await client.connect(transport);
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, ['get_event_details', 'search_events', 'search_scholarships']);

    const eventResult = await callTool('search_events', { page: 1, pageSize: 1 });
    assert.ok(Array.isArray(eventResult.events));
    const scholarshipResult = await callTool('search_scholarships', { page: 1, pageSize: 1 });
    assert.ok(Array.isArray(scholarshipResult.events));

    const slug =
      eventResult.events[0]?.slug ?? 'event-00000000-0000-0000-0000-000000000000';
    const details = await client.callTool({
      name: 'get_event_details',
      arguments: { slug },
    });
    if (eventResult.events.length) {
      assert.equal(details.isError, false);
      assert.equal(details.structuredContent.event.slug, slug);
    } else {
      assert.equal(details.isError, true);
    }
    callSamples.push({ name: 'get_event_details', elapsedMs: 0 });

    const latencies = callSamples.map((sample) => sample.elapsedMs);
    console.log(
      JSON.stringify({
        enabled: true,
        clientSdk: '2.5.0',
        tools: names,
        httpRequests: httpSamples.length,
        httpStatuses: httpSamples.map((sample) => sample.status),
        responseBytesTotal: httpSamples.reduce((sum, sample) => sum + sample.responseBytes, 0),
        eventResults: eventResult.events.length,
        scholarshipResults: scholarshipResult.events.length,
        detailResult: eventResult.events.length ? 'found' : 'not-found',
        toolCallLatenciesMs: callSamples,
        sampleCount: callSamples.length,
        sampleP50Ms: percentile(latencies, 50),
        sampleP95Ms: percentile(latencies, 95),
        sampleP99Ms: percentile(latencies, 99),
        percentilesAreDescriptiveOnly: true,
      }),
    );
  } finally {
    await client.close();
  }
}
