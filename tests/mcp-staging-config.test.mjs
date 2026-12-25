import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMcpStagingConfig } from '../scripts/create-mcp-staging-config.mjs';

const template = await readFile('workers/mcp/wrangler.staging.toml', 'utf8');

test('MCP staging config is fail-closed by default', () => {
  const result = renderMcpStagingConfig(template, false);
  assert.match(result.config, /^MCP_ENABLED = "false"$/m);
  assert.match(result.config, /^MCP_RELEASE_APPROVED = "false"$/m);
  assert.match(result.config, /^MCP_DAILY_TOOL_LIMIT = "0"$/m);
  assert.equal(result.origin, 'https://techsava-event-mcp-staging.nitr0yukkuri.workers.dev');
});

test('temporary MCP staging test has a fixed global daily budget', () => {
  const result = renderMcpStagingConfig(template, true);
  assert.match(result.config, /^MCP_ENABLED = "true"$/m);
  assert.match(result.config, /^MCP_RELEASE_APPROVED = "true"$/m);
  assert.match(result.config, /^MCP_DAILY_TOOL_LIMIT = "50"$/m);
  assert.match(result.config, /database_name = "event-community-catalog-staging"/);
});

test('MCP staging config generator rejects a production profile', () => {
  assert.throws(
    () =>
      renderMcpStagingConfig(template.replace('techsava-event-mcp-staging', 'production'), true),
    /Unexpected MCP staging config profile/,
  );
});
