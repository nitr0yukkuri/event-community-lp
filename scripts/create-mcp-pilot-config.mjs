import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pilotActive, PILOT_DAILY_LIMIT } from '../shared/mcp/pilot.mjs';
const inputPath = 'workers/mcp/wrangler.pilot.example.toml';
const outputPath = 'workers/mcp/wrangler.pilot.generated.toml';
const zeroId = '00000000-0000-0000-0000-000000000000';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function renderMcpPilotConfig(template, rootConfig, options = {}, now = Date.now()) {
  const { enabled = false, confirmed = false, origin = '', expires = '' } = options;
  if (typeof enabled !== 'boolean' || typeof confirmed !== 'boolean')
    throw Error('Invalid pilot activation flags');
  for (const required of [
    'name = "event-community-mcp-pilot"',
    'MCP_ACCESS_MODE = "private_bearer"',
    'workers_dev = false',
    'preview_urls = false',
    'MCP_ENABLED = "false"',
    'MCP_RELEASE_APPROVED = "false"',
    'CATALOG_ENABLED = "false"',
    'PUBLIC_INDEXABLE = "false"',
    'MCP_SKILLS_ENABLED = "false"',
    'MCP_SKILLS_LICENSE_APPROVED = "false"',
    'database_name = "event-community-catalog"',
    'database_id = "' + zeroId + '"',
  ])
    if (!template.split(/\r?\n/).includes(required)) throw Error('Unexpected pilot template');
  // The only allowed D1 binding comes from the reviewed Site main config, not a
  // supplied ID, staging account secret or inferred DB name.
  const bindings = rootConfig.d1_databases?.filter((x) => x.binding === 'EVENTS_DB');
  const db = bindings?.length === 1 && bindings[0];
  if (
    !db ||
    db.database_name !== 'event-community-catalog' ||
    !uuid.test(db.database_id) ||
    db.database_id === zeroId
  )
    throw Error('Production D1 binding is not configured');
  if (enabled) {
    if (!confirmed) throw Error('Complete the release checklist before enabling the pilot');
    let u;
    try {
      u = new URL(origin);
    } catch {
      throw Error('Invalid pilot origin');
    }
    if (
      u.protocol !== 'https:' ||
      u.origin !== origin ||
      !/^event-community-mcp-pilot\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)
    )
      throw Error('Verify the exact pilot workers.dev origin');
    // Validate expiration with a synthetic non-secret credential, never read or write the real token.
    if (!pilotActive({ MCP_PILOT_EXPIRES_AT: expires, MCP_PILOT_TOKEN: 'z'.repeat(43) }, now))
      throw Error('Pilot expiry must be a UTC whole-second timestamp within the next 7 days');
  }
  let config = template.replace(/\r\n/g, '\n');
  function replace(name, value) {
    const pattern = new RegExp('^' + name + ' = "[^"]*"$', 'gm');
    if ([...config.matchAll(pattern)].length !== 1)
      throw Error('Missing or duplicate variable: ' + name);
    config = config.replace(pattern, name + ' = "' + value + '"');
  }
  replace('database_id', db.database_id);
  replace('MCP_ENABLED', String(enabled));
  replace('MCP_RELEASE_APPROVED', String(enabled));
  // This flag is local to the separate MCP pilot; the Site flags are unchanged.
  replace('CATALOG_ENABLED', String(enabled));
  replace('MCP_DAILY_TOOL_LIMIT', enabled ? String(PILOT_DAILY_LIMIT) : '0');
  replace('MCP_PUBLIC_ORIGIN', enabled ? origin : '');
  replace('MCP_PILOT_EXPIRES_AT', enabled ? expires : '');
  if (enabled) config = config.replace(/^workers_dev = false$/m, 'workers_dev = true');
  return config;
}
async function main() {
  const enabled = process.env.MCP_PILOT_ENABLED ?? 'false';
  if (!['true', 'false'].includes(enabled)) throw Error('MCP_PILOT_ENABLED must be true or false');
  const root = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  const config = renderMcpPilotConfig(await readFile(inputPath, 'utf8'), root, {
    enabled: enabled === 'true',
    confirmed: process.env.MCP_PILOT_RELEASE_CONFIRMED === 'true',
    origin: process.env.MCP_PILOT_ORIGIN,
    expires: process.env.MCP_PILOT_EXPIRES_AT,
  });
  await writeFile(outputPath, config, { mode: 0o600 });
  console.log(
    'Generated isolated MCP pilot config; ' +
      (enabled === 'true' ? 'time-bounded pilot enabled in file only.' : 'disabled.'),
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
