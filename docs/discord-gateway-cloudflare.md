# Discord Gateway on Cloudflare

This Worker keeps the Event Publisher bot online through one SQLite-backed Durable Object. It is separate from the HTTP interaction endpoint in `workers/publisher` and does not need D1.

## Runtime design

- The current Worker URL is `https://event-community-gateway.tsaba.workers.dev`. The Cloudflare account subdomain was migrated, so older Worker hostnames no longer route. The public site canonical remains `https://techsaba.pages.dev/`.
- A one-time authenticated `/start` request starts the named Durable Object. An authenticated `/status` request reports its state and also recovers a missing connection.
- The Durable Object calls Discord's `Get Gateway Bot` endpoint, connects to the returned URL, sends an online presence, follows Discord heartbeats, resumes sessions after recoverable disconnects, and reconnects with jittered backoff after other failures.
- Before a fresh Identify, it checks Discord's session-start allowance and waits for the reset when no Identify attempts remain. It also respects Discord's `Retry-After` response on HTTP 429.
- A five-minute Durable Object alarm is a recovery check after runtime restarts. It does not use a Worker Cron Trigger.
- The bot token is stored as the `DISCORD_BOT_TOKEN` Worker secret. A separate, randomly generated 256-bit `GATEWAY_CONTROL_TOKEN` protects `/start` and `/status`. Never use the bot token as the endpoint's control credential.
- `scripts/configure-discord-gateway-cloudflare.ps1` stores no new local token. It uses the Windows-user DPAPI token file if available; otherwise it asks for the bot token through a hidden PowerShell prompt. The token is piped into Wrangler's secret input and is not printed.
- After Cloudflare reports `online`, the script stops the old local Gateway process and removes its scheduled task when Windows permits. If process discovery is blocked, it says so and asks you to close the old bot window.

## Deploy and start

Run these from the repository root after authenticating Wrangler to the intended Cloudflare account:

```powershell
npx wrangler login
npx wrangler deploy --config workers/gateway/wrangler.jsonc
& '.\scripts\configure-discord-gateway-cloudflare.ps1'
```

The setup script asks for the existing Discord token only if the DPAPI token file is absent. It waits for the Gateway `READY` state before stopping the local process. If the token was entered in the prompt, the same hidden prompt is the only manual step required to place it in Cloudflare.

## Recovery and logs

Run the setup script again to rotate the control token, update the Discord token secret, and restart the Gateway session. The authenticated `/start` call clears a fatal state and opens a fresh session, so use it after correcting a token or Discord configuration. If the bot is not reported online, inspect logs with:

```powershell
npx wrangler tail --config workers/gateway/wrangler.jsonc
```

The Worker logs contain connection states and Discord close codes, not the token. A Discord `4014` close means the app is attempting to use a privileged intent it has not enabled; this Gateway identifies with zero intents, so `4004` usually points to a bad or revoked token. Do not paste any token into chat or log output.

## Runtime limits and cost

- Outbound WebSockets do not support Durable Object hibernation. The Gateway heartbeat timers and open connection keep the object active, which is necessary for a continuously online bot.
- At the full 128 MB Durable Object memory limit, 31 days of continuous activity is about 342,835 GB-seconds. Cloudflare currently includes 13,000 GB-seconds per day on Workers Free and 400,000 GB-seconds per month on Workers Paid. One 128 MB always-on object is below either allowance by itself, but other Durable Object usage in the account shares those allowances. Check the account's Durable Objects usage and set a spending limit or alert before depending on it.
- Cloudflare may interrupt connections during runtime or host updates. The object reconnects; a lost session causes a fresh Identify. The setup script confirms `READY` before it stops the local process.
- This Worker only maintains Gateway presence. The separate Publisher HTTP endpoint still needs its own production configuration, public key secret, and D1 setup before slash-command publishing is live.

