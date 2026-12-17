// Test-only loopback adapter: production requires exact HTTPS origin.
import { handleMcp } from '../../shared/mcp/server.mjs';
export { McpBudget } from '../../shared/mcp/budget.mjs';
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/mcp') return new Response(null, { status: 404 });
    const headers = new Headers(request.headers);
    headers.set('Host', 'mcp.example.net');
    return handleMcp(
      new Request('https://mcp.example.net/mcp', {
        method: request.method,
        headers,
        body: request.body,
        duplex: 'half',
      }),
      env,
    );
  },
};
