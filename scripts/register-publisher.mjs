import { commands } from '../workers/publisher/commands.mjs';
// Keep existing editor registrations unchanged. Member rollout explicitly upserts only /events.
const memberOnly = process.argv.includes('--member-catalog-only');
const selected = commands.filter((command) => (command.name === 'events') === memberOnly);
if (!process.argv.includes('--apply')) {
  console.log('Dry run. Guild command definitions:', JSON.stringify(selected, null, 2));
  process.exit(0);
}
const {
  DISCORD_APPLICATION_ID: app,
  DISCORD_GUILD_ID: guild,
  DISCORD_BOT_TOKEN: token,
} = process.env;
if (!/^\d{17,22}$/.test(app ?? '') || !/^\d{17,22}$/.test(guild ?? '') || !token)
  throw Error('Set DISCORD_APPLICATION_ID, DISCORD_GUILD_ID and DISCORD_BOT_TOKEN locally.');
const base = 'https://discord.com/api/v10/applications/' + app + '/guilds/' + guild + '/commands';
// POST upserts this command by name; never bulk overwrite unrelated commands.
for (const command of selected) {
  const response = await fetch(base, {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error('Discord registration status ' + response.status);
  console.log('Registered:', command.name);
}
