#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

if [[ "${PERF_SEND_TO_GRAFANA_CLOUD:-}" != "true" ]]; then
  echo "Refusing to send metrics. Set PERF_SEND_TO_GRAFANA_CLOUD=true to opt in." >&2
  exit 2
fi

: "${K6_PROMETHEUS_RW_SERVER_URL:?Set the Grafana Cloud Prometheus remote-write endpoint}"
: "${K6_PROMETHEUS_RW_USERNAME:?Set the Grafana Cloud Prometheus instance ID}"
: "${K6_PROMETHEUS_RW_PASSWORD:?Set a Grafana Cloud access policy token with metrics:write}"

node - "$K6_PROMETHEUS_RW_SERVER_URL" <<'NODE'
const url = new URL(process.argv[2]);
if (
  url.protocol !== "https:" ||
  !url.hostname.endsWith(".grafana.net") ||
  url.pathname !== "/api/prom/push" ||
  url.search ||
  url.hash
) {
  throw new Error("Remote-write URL must be a Grafana Cloud https://*.grafana.net/api/prom/push endpoint");
}
NODE

profile="${PERF_PROFILE:-smoke}"
case "$profile" in
  smoke)
    ;;
  users500)
    if [[ "${PERF_CONFIRM_500_VU:-}" != "yes" ]]; then
      echo "The 500-VU profile needs PERF_CONFIRM_500_VU=yes as a separate opt-in." >&2
      exit 2
    fi
    ;;
  *)
    echo "PERF_PROFILE must be smoke or users500." >&2
    exit 2
    ;;
esac

tmpdir="$(mktemp -d)"
ready="$tmpdir/ready.json"
server_log="$tmpdir/server.log"
server_pid=""

cleanup() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$tmpdir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PERF_METRICS=true PERF_ROWS=100 PERF_READY_FILE="$ready" \
  node perf/local-site-api-server.mjs >"$server_log" 2>&1 &
server_pid=$!

for attempt in $(seq 1 240); do
  if [[ -s "$ready" ]]; then
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    cat "$server_log" >&2
    exit 1
  fi
  sleep 1
done

if [[ ! -s "$ready" ]]; then
  cat "$server_log" >&2
  echo "Local synthetic Site API did not become ready." >&2
  exit 1
fi

curl --fail --silent --show-error --max-time 3 \
  http://127.0.0.1:8788/api/events/summary >/dev/null

event_slug="$(node -e "process.stdout.write(JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')).eventSlug)" "$ready")"
if [[ ! "$event_slug" =~ ^event-[a-f0-9-]{36}$ ]]; then
  echo "The local server did not return a synthetic event slug." >&2
  exit 1
fi

test_id="site-api-$(date -u +%Y%m%dT%H%M%SZ)-$$"
set +e
K6_PROMETHEUS_RW_TREND_STATS='p(50),p(95),p(99)' \
  k6 run -o experimental-prometheus-rw \
  --summary-trend-stats='avg,min,med,max,p(50),p(95),p(99),count' \
  --env PERF_MODE=site-api \
  --env PERF_PROFILE="$profile" \
  --env PERF_ORIGIN=http://127.0.0.1:8788 \
  --env PERF_EVENT_SLUG="$event_slug" \
  --env PERF_TEST_ID="$test_id" \
  perf/site-api.k6.js
k6_status=$?
set -e

if [[ "$profile" == "users500" && "$k6_status" == 99 ]]; then
  echo "500-VU diagnostic finished; its thresholds were exceeded. Grafana testid: $test_id"
  exit 0
fi
if [[ "$k6_status" != 0 ]]; then
  exit "$k6_status"
fi

echo "Local synthetic metrics sent to Grafana Cloud. Grafana testid: $test_id"
