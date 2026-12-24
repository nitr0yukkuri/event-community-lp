# MCP protocol contract and deployment runbook (#69–73)

See the [Remote MCP architecture decision](adr/remote-mcp-server.md) for the chosen boundaries, alternatives, and consequences. This page records the protocol, operational configuration, and release gates.

MCP is a separately configured tool integration, not a global AI search ranking mechanism. Start with a stateless, read-only Worker and the existing approved D1 projection. No server-side LLM, OAuth, arbitrary fetch, SQL or publication. The anonymous endpoint remains disabled by default and requires `MCP_RELEASE_APPROVED=true`, an exact HTTPS origin, catalog enabled/indexable, configured invitation and both rate-limit bindings. No cookies/session state; reject unapproved browser Origin and alternate hosts, no CORS. Native server clients may omit Origin. No verified public staging or production endpoint is recorded; a staging configuration exists, but deployment and client validation remain unverified.

## Protocol decision

Pinned official TypeScript SDK `@modelcontextprotocol/server` 2.5.0 (lock resolved in CI). `createMcpHandler` uses its 2026-07-28 per-request mode and stateless legacy negotiation. JSON Schema derives from the existing contract via `fromJsonSchema`; domain validation remains independent. The HTTP gate only allows one JSON-RPC request, initialization/discovery, ping, list/call tools and lifecycle notifications; no subscription streams or arbitrary methods. GET/DELETE are disabled. The older handwritten transport was replaced; current SDK/client protocol behavior still requires real Inspector/client integration and workerd verification. [SDK serving guidance](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard).

## Contract

Tools: `search_events`, `search_scholarships`, `get_event_details`. Exact JP country only, including online entries only if explicitly JP. Unknown country is excluded. Limit 1–10; page 1–20, offset pagination can drift with updates. Date interval uses event start JST, end exclusive. Student audience ≠ student-only. Scholarship vocational eligibility ≠ general attendance eligibility. Future support deadline ≠ currently open. CfP, social fee, support amounts and student-only filters are unavailable. Confirm official sources. Tool result fields are explicitly allowlisted; no raw description, internal evidence, actor or candidate data. No automatic retries or writes. Body 16 KiB, structured content 48 KiB before duplication, 4-second application timeout (does not cancel D1 execution). No cache. No raw query logging. SDK diagnostics are suppressed at this layer; record aggregate status only.

## Deployment and security gate

Copy `workers/mcp/wrangler.example.toml` to ignored `wrangler.toml`; replace the dummy D1 ID with the staging database and distinct account rate namespaces. Configure the exact public HTTPS origin and route `/mcp`, disable alternate hosts. Keep `MCP_ENABLED=false` until real staging checks complete. Two approximate Cloudflare location-local rate limits (60/min aggregate, 15/min per client IP; shared proxy clients may share limit) are not worldwide strict quotas. Do not promise zero cost: measure Worker requests/CPU and D1 `rows_read` for actual load, configure WAF and account alerts, reserve capacity for Publisher. A strict shared quota or separate public service/database may be needed before open access. See [Cloudflare rate-limit binding guidance](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).

Run `npm test` and `npm run check:mcp`, then connect MCP Inspector and a supported client to staging. Test lifecycle, invalid origins, rate limits, disabled/stop, date/eligibility, malformed data, 429/503, no cache, and data leakage. Record protocol versions, actual clients, p95 and usage. Do not enable until these pass. No current deployment or real-client test is claimed.

## Global D1 admission

A single named SQLite Durable Object reserves a UTC-day permit transactionally before every tool invocation. Default 0 is fail-closed; operators configure 1–10000 after measurement. No refund for failure or timeout. It limits tool calls, not actual dollars, Worker ingress, DO requests or variable D1 row counts. Other endpoints remain outside this budget. Keep zone controls and real load/usage measurement as launch gates. Do not recreate the DO namespace during the day. See [Durable Objects SQLite storage guidance](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

## Optional Skills extension

SEP-2640 catalog uses the SDK's `memorySkillFiles`/SkillsExtension and exactly eight bundled repository files. Both `MCP_SKILLS_ENABLED` and `MCP_SKILLS_LICENSE_APPROVED` must be true. No arbitrary filesystem/URLs or scripts; GitHub remains fallback. Catalog cached per isolate; tests compare source bytes. Real host extension negotiation and license approval remain required. See [SDK Skills guidance](https://ts.sdk.modelcontextprotocol.io/v2/servers/skills.html).

Program-specific benefit, eligibility and future-deadline predicates now match the same reviewed scholarship program; old aggregate flags are labeled and never used for targeted queries. MCP results include revision, explicit country and public_access, program list and matching_scholarship_ids where filtered. Actual availability and exact eligibility still require official sources.

MCP admission waits at most 1.5 seconds in the adapter; timeout fails closed (a permit may still be consumed, no SQL starts). The result envelope, including duplicated text/structuredContent, is limited to 48 KiB before SDK transport framing. This is not a transport-wide byte guarantee. Skills 1.1 references explain program IDs, legacy aggregates and editorial change summaries.
