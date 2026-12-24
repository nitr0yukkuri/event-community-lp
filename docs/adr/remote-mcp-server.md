# ADR: Read-only Remote MCP for Japanese tech-event search

**Status:** Accepted for implementation; public release remains gated.
**Related:** Issues #69, #70, #71.

## Context

MCP clients need a stable way to search the same approved Japanese event data as the website. The integration must preserve the public projection boundary, work without server-side model calls, and stay isolated from Discord publishing and editorial writes. An MCP endpoint does not make the project appear automatically in general AI search results.

The repository already has a shared search contract and an approved D1 projection. The design must keep those as the source of truth while preventing an optional MCP integration from weakening the website's publication or privacy rules.

## Decision

Run MCP in a separate Cloudflare Worker. Use the pinned official TypeScript SDK 2.5.0 with Streamable HTTP JSON responses, stateless handling, and the shared search contract and approved public projection. The server reports package version 1.2.0; the SDK handler's per-request mode is dated 2026-07-28. The protocol path is implemented, but remote client interoperability is not verified. MCP is an adapter for tool clients; it does not own search semantics or ingestion. The website and its JSON/feed routes remain separate HTTP representations of the same approved catalog.

Expose only three read-only tools:

- `search_events`
- `search_scholarships`
- `get_event_details`

Validate the input at both the MCP schema and domain-contract layers. Project only allowlisted public fields. Do not expose raw event descriptions, internal evidence, actor data, candidate records, SQL, arbitrary URL fetches, writes, or server-side LLM calls.

Keep the production endpoint disabled by default. When enabled, it has no OAuth, API key, or other client authentication and is therefore a public anonymous read service. Release requires explicit approval flags, the configured HTTPS origin, catalog/indexability gates, both rate-limit bindings, and a configured invitation. Reject alternate hosts and unapproved browser origins. Native clients may omit `Origin`; the browser `Origin` allowlist is not authentication, and no browser CORS access is provided. The staging config currently contains true enable flags and must be treated as publicly callable if deployed.

Each tool call reserves one permit in a globally named SQLite Durable Object before D1 work. This limits daily tool calls; it is not a dollar, ingress, or D1-rows-read cap. Cloudflare location-local rate limits provide a separate approximate request control.

## Alternatives considered

- **Add MCP to the Site Worker:** rejected for the initial release. A separate Worker isolates MCP release flags, client protocol changes, and rate-limit configuration from normal page delivery.
- **Hand-written MCP transport:** rejected. Use the official SDK for protocol parsing and tool registration.
- **Stateful sessions, OAuth, or server-side LLM:** deferred. The initial tools are anonymous, read-only public-data queries and do not need server-side session state or generated facts. Revisit authentication only if measured client needs and abuse controls justify it.
- **Queues or a separate database:** not selected for read-only search. MCP reads the existing D1 projection and does not own ingestion or publication.
- **Additional tools for hackathons or conference opportunities:** not added initially. The common search contract and tags can express the supported subset; unsupported CfP and student-only predicates must stay unavailable rather than being inferred.

## Consequences and limits

The website and MCP use the same publication state and search semantics. Unpublishing removes the origin result, but no cache is used and downstream client copies cannot be controlled. Offset pagination can shift when records change.

The endpoint remains unsuitable for a production release until a real staging deployment has passed MCP Inspector and supported-client checks. Measure tool-call latency, D1 `rows_read`, Worker CPU, errors, quota behavior, and capacity under an approved test budget. The daily Durable Object limit and Cloudflare rate bindings do not by themselves prove zero cost or prevent all ingress cost.

## Implementation references

See [MCP protocol contract and deployment runbook](../mcp.md) for the canonical tool schemas in `shared/mcp/contract.mjs`, request limits, staging exposure, failure behavior, and release checks. No MCP deploy workflow or real-client staging evidence exists yet. See [architecture overview](../architecture.md) for Worker and D1 boundaries.
