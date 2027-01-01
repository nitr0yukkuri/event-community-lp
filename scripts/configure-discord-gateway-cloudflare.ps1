$ErrorActionPreference = 'Stop'

# The checked-in Worker implements only optional presence. The deployed Gateway
# may also ingest Discord events and own other routes. Do not provision tokens,
# register commands, call HTTP endpoints or stop local processes before an
# independently reviewed, deployment-specific reconciliation. The former setup
# implementation is preserved in Git history, not executable from this checkout.
throw 'Gateway setup is blocked: deployed scope is not reconciled with the presence-only candidate. See docs/discord-gateway-cloudflare.md.'
