import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const inputPath = 'workers/mcp/wrangler.staging.toml';
const outputPath = 'workers/mcp/wrangler.staging.generated.toml';

export function renderMcpStagingConfig(template, enabled) {
  if (typeof enabled !== 'boolean') throw new Error('MCP staging enabled must be a boolean.');
  for (const required of [
    'name = "techsava-event-mcp-staging"',
    'workers_dev = true',
    'MCP_ACCESS_MODE = "anonymous"',
    'database_name = "event-community-catalog-staging"',
  ]) {
    if (!template.includes(required)) throw new Error('Unexpected MCP staging config profile.');
  }

  const originLine = template.match(/^MCP_PUBLIC_ORIGIN = "([^"]+)"\r?$/m);
  if (!originLine) throw new Error('Missing MCP_PUBLIC_ORIGIN.');
  const origin = new URL(originLine[1]);
  if (
    origin.protocol !== 'https:' ||
    !origin.hostname.endsWith('.workers.dev') ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  ) {
    throw new Error('MCP staging origin must be an HTTPS workers.dev origin.');
  }

  let config = template;
  const values = {
    MCP_ENABLED: enabled ? 'true' : 'false',
    MCP_RELEASE_APPROVED: enabled ? 'true' : 'false',
    MCP_DAILY_TOOL_LIMIT: enabled ? '50' : '0',
  };
  for (const [name, value] of Object.entries(values)) {
    const pattern = new RegExp('^' + name + ' = "[^"]*"\\r?$', 'gm');
    const matches = [...config.matchAll(pattern)];
    if (matches.length !== 1) throw new Error('Missing or duplicate staging variable: ' + name);
    config = config.replace(pattern, name + ' = "' + value + '"');
  }

  return { config, origin: origin.origin };
}

async function main() {
  const enabledText = process.env.MCP_STAGING_ENABLED;
  if (enabledText !== 'true' && enabledText !== 'false') {
    throw new Error('MCP_STAGING_ENABLED must be true or false.');
  }
  const template = await readFile(inputPath, 'utf8');
  const result = renderMcpStagingConfig(template, enabledText === 'true');
  await writeFile(outputPath, result.config, { mode: 0o600 });
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, 'mcp_public_origin=' + result.origin + '\n');
  }
  console.log(
    'Generated isolated MCP staging config; public endpoint ' +
      (enabledText === 'true' ? 'enabled for the bounded test.' : 'disabled.'),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
