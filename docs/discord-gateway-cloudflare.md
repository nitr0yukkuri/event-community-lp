# Discord Gateway on Cloudflare

This optional Worker can keep the Event Publisher bot online through one SQLite-backed Durable Object. It is separate from the HTTP interaction endpoint in `workers/publisher` and does not need D1.

## Runtime design

- The current Worker URL is `https://event-community-gateway.tsaba.workers.dev`. The Cloudflare account subdomain was migrated, so older Worker hostnames no longer route. The public site canonical remains `https://techsaba.pages.dev/`.
- A one-time authenticated `/start` request starts the named Durable Object. An authenticated `/status` request reports its state and also recovers a missing connection.
- The Durable Object calls Discord's `Get Gateway Bot` endpoint, connects to the returned URL, sends an online presence, follows Discord heartbeats, resumes sessions after recoverable disconnects, and reconnects with jittered backoff after other failures.
- Before a fresh Identify, it checks Discord's session-start allowance and waits for the reset when no Identify attempts remain. It also respects Discord's `Retry-After` response on HTTP 429.
- While enabled, a five-minute Durable Object alarm is a recovery check after runtime restarts. It does not use a Worker Cron Trigger.
- The bot token is stored as the `DISCORD_BOT_TOKEN` Worker secret. A separate, randomly generated 256-bit `GATEWAY_CONTROL_TOKEN` protects `/start` and `/status`. Never use the bot token as the endpoint's control credential.
- `scripts/configure-discord-gateway-cloudflare.ps1` stores no new local token. It uses the Windows-user DPAPI token file if available; otherwise it asks for the bot token through a hidden PowerShell prompt. The token is piped into Wrangler's secret input and is not printed.
- After Cloudflare reports `online`, the script stops the old local Gateway process and removes its scheduled task when Windows permits. If process discovery is blocked, it says so and asks you to close the old bot window.

## Disable optional online presence (reviewed deployment only)

The checked-in Gateway config explicitly sets `GATEWAY_PRESENCE_ENABLED="false"`. The
code change alone does not alter any deployed version. It affects only the online presence
Worker, not HTTP Discord interactions, commands, Publisher, Go Bot, D1, or the Discord
application/token configuration.

After confirming the exact account, Worker name, existing version/configuration and that this
Worker is used only for presence, deploy only this Worker (not Publisher or Site) using its
existing Gateway config. Do not rotate secrets, run the credential setup script, delete the
Worker/DO namespace, or remove Discord commands. Existing tokens are not read or changed by
this procedure. With the disabled version active, authenticated `GET /status` returns
`{"state":"disabled"}` directly, without waking the DO; authenticated `POST /start`
returns 503. Unauthenticated requests are still rejected.

The old live DO may continue running while Cloudflare propagates/defer-applies the new
version. The first legacy five-minute recovery alarm handled by the disabled version
closes any socket, cancels heartbeat/reconnect/connection timers, fences and aborts pending
connection discovery, deletes the alarm, and never schedules another. Do not assume
deployment or a disabled status response alone proves that the previously active object
has stopped. Allow for the deferred code-update interval (normally up to five minutes)
plus the next previously scheduled five-minute alarm, and account for delayed alarm
delivery. Verify the disabled status, observe the stop log
`presence_disabled_alarm_deleted` (if a legacy alarm executes), and check DO active
duration/connection metrics for cessation; also verify an existing HTTP command still
works using an authorized staging/safe read-only smoke test. Do not claim an exact
stop time or savings until these checks are observed. If any unexpected impact is seen,
stop the rollout and use the reversible enable procedure below.

## Re-enable presence and start

Only if presence is wanted again, explicitly set `GATEWAY_PRESENCE_ENABLED="true"`
in the reviewed Gateway config and deploy only this Worker. The old recovery alarm
was removed, so use the authenticated `POST /start` with the existing control secret,
then authenticated `GET /status` to verify `online`; do not rotate tokens as part of
a normal re-enable. The old unset variable is backward-compatible, but configured
values other than the exact string `true` disable presence.

For **initial installation only**, explicitly enable the setting above, then run these
from the repository root after authenticating Wrangler to the intended Cloudflare account:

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

