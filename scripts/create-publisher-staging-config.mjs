import { writeFile } from 'node:fs/promises';
import { siteConfigFromEnv } from '../shared/site/seo.mjs';

const snowflake = /^\d{17,22}$/;
function requireSnowflake(name, value) {
  if (!snowflake.test(value ?? '')) {
    throw new Error(`Invalid or missing ${name}.`);
  }
  return value;
}
function requireSnowflakeList(name, value) {
  const ids = (value ?? '').split(',').map((id) => id.trim());
  if (!ids.length || ids.some((id) => !snowflake.test(id))) {
    throw new Error(`Invalid or missing ${name}.`);
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error(`Duplicate IDs in ${name}.`);
  }
  return ids.join(',');
}

const applicationId = requireSnowflake(
  'DISCORD_APPLICATION_ID',
  process.env.DISCORD_APPLICATION_ID,
);
const guildId = requireSnowflake('DISCORD_GUILD_ID', process.env.DISCORD_GUILD_ID);
const channelIds = requireSnowflakeList('PUBLISHER_CHANNEL_IDS', process.env.PUBLISHER_CHANNEL_IDS);
const roleIds = requireSnowflakeList('PUBLISHER_ROLE_IDS', process.env.PUBLISHER_ROLE_IDS);
const databaseId = process.env.STAGING_D1_ID ?? '';
if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(databaseId)) {
  throw new Error('Invalid or missing STAGING_D1_ID.');
}
if (!['true', 'false'].includes(process.env.PUBLISHER_ENABLED)) {
  throw new Error('PUBLISHER_ENABLED must be true or false.');
}
const memberEnabled = process.env.MEMBER_CATALOG_ENABLED ?? 'false';
if (!['true', 'false'].includes(memberEnabled)) throw new Error('Invalid MEMBER_CATALOG_ENABLED.');
const site = siteConfigFromEnv(process.env).url ?? '';
if (memberEnabled === 'true' && !site)
  throw new Error('Set the public staging catalog HTTPS origin.');
const roleFilters = process.env.MEMBER_CATALOG_ROLE_FILTERS || '{}';

const config = `name = "event-community-publisher-staging"
main = "index.mjs"
compatibility_date = "2026-12-09"
workers_dev = true
preview_urls = false

[vars]
DISCORD_APPLICATION_ID = "${applicationId}"
DISCORD_GUILD_ID = "${guildId}"
PUBLISHER_CHANNEL_IDS = "${channelIds}"
PUBLISHER_ROLE_IDS = "${roleIds}"
PUBLISHER_ENABLED = "${process.env.PUBLISHER_ENABLED}"
MEMBER_CATALOG_ENABLED = "${memberEnabled}"
PUBLIC_SITE_URL = ${JSON.stringify(site)}
MEMBER_CATALOG_ROLE_FILTERS = ${JSON.stringify(roleFilters)}
SOURCE_FETCH_ENABLED = "false"
SOURCE_CRON_ENABLED = "false"
SCHOLARSHIP_CHECK_ENABLED = "false"
SOURCE_RULES = "[]"
AUDIT_RETENTION_DAYS = ""


[[d1_databases]]
binding = "EVENTS_DB"
database_name = "event-community-publisher-staging"
database_id = "${databaseId}"
migrations_dir = "../../migrations"
`;

await writeFile('workers/publisher/wrangler.staging.generated.toml', config, {
  mode: 0o600,
});
console.log('Generated isolated Publisher staging Wrangler config.');
