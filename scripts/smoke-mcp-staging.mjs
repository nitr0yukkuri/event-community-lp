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
      const method = String(
        init?.method ?? (input instanceof Request ? input.method : 'GET'),
      ).toUpperCase();
      const started = performance.now();
      const response = await fetch(input, init);
      const elapsedMs = Math.round(performance.now() - started);
      const responseBytes = (await response.clone().arrayBuffer()).byteLength;
      httpSamples.push({ method, status: response.status, elapsedMs, responseBytes });
      if (method === 'POST') {
        assert.ok(
          [200, 202].includes(response.status),
          'MCP staging POST must return HTTP 200 or 202',
        );
      } else if (method === 'GET') {
        assert.equal(response.status, 405, 'MCP staging GET stream probe must be rejected');
      } else {
        assert.fail('Unexpected MCP staging request method: ' + method);
      }
      return response;
    },
  });
  const client = new Client({ name: 'event-share-mcp-staging-smoke', version: '1.0.0' });
  const callSamples = [];

  async function callTool(name, args = {}, allowError = false) {
    const started = performance.now();
    const result = await client.callTool({ name, arguments: args });
    const elapsedMs = Math.round(performance.now() - started);
    if (!allowError && result.isError) throw new Error('MCP staging tool call failed: ' + name);
    callSamples.push({ name, elapsedMs, isError: Boolean(result.isError) });
    return result;
  }

  try {
    await client.connect(transport);
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, ['get_event_details', 'search_events', 'search_scholarships']);

    const eventResult = await callTool('search_events', { page: 1, limit: 1 });
    assert.ok(Array.isArray(eventResult.structuredContent.events));
    const scholarshipResult = await callTool('search_scholarships', { page: 1, limit: 1 });
    assert.ok(Array.isArray(scholarshipResult.structuredContent.events));

    // Initialization and discovery count toward the existing 5 requests/minute client limit.
    await new Promise((resolve) => setTimeout(resolve, 61_000));

    const slug =
      eventResult.structuredContent.events[0]?.slug ?? 'event-00000000-0000-0000-0000-000000000000';
    const details = await callTool('get_event_details', { slug }, true);
    if (eventResult.structuredContent.events.length) {
      assert.equal(details.isError, false);
      assert.equal(details.structuredContent.event.slug, slug);
    } else {
      assert.equal(details.isError, true);
    }

    const httpResponseFailures = httpSamples.filter(
      ({ method, status }) =>
        (method === 'POST' && ![200, 202].includes(status)) ||
        (method === 'GET' && status !== 405) ||
        !['POST', 'GET'].includes(method),
    );
    assert.deepEqual(httpResponseFailures, [], 'Unexpected MCP staging HTTP method or status');

    console.log(
      JSON.stringify({
        enabled: true,
        clientSdk: '2.5.0',
        tools: names,
        httpRequests: httpSamples.length,
        httpMethods: httpSamples.map((sample) => sample.method),
        httpStatuses: httpSamples.map((sample) => sample.status),
        responseBytesTotal: httpSamples.reduce((sum, sample) => sum + sample.responseBytes, 0),
        eventResults: eventResult.structuredContent.events.length,
        scholarshipResults: scholarshipResult.structuredContent.events.length,
        detailResult: eventResult.structuredContent.events.length ? 'found' : 'not-found',
        toolCallLatenciesMs: callSamples,
      }),
    );
  } finally {
    await client.close();
  }
}
