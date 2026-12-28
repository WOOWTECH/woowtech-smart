#!/bin/bash
# STAND-IN for CI only: not the review hosts' entrypoint (no firewall, no seeds that wait).
# It writes a throw-away config (every provider off except the stand-in Demo Agent, including 0.18.1's
# built-in antigravity and muse, as the review hosts' upgrade does: RUNBOOK B), seeds the fake
# project and runs the daemon as user paseo, so the workflows can check that the image boots through
# its real ENTRYPOINT (tini -> this file) with the volume at /home/paseo.
#   relay OFF (default): review-host-image-check.yml boots it with no network.
#   STANDIN_RELAY_ENDPOINT=127.0.0.1:<port>: review-host-app-e2e.yml turns the relay on against a
#   relay the workflow runs on the runner's loopback (wrangler dev --local, no TLS), so the phone app
#   pairs through a relay the way a reviewer's does. Only a loopback endpoint is accepted.
set -eu
relay=${STANDIN_RELAY_ENDPOINT:-}
case "$relay" in
  "" | 127.0.0.1:[0-9]*) ;;
  *) echo "stand-in entrypoint: refusing relay endpoint '$relay' (loopback only)" >&2; exit 2 ;;
esac
cfg="$PASEO_HOME/config.json"
mkdir -p "$PASEO_HOME"
if [ ! -f "$cfg" ]; then
  node - "$cfg" "$(cat /etc/review-acp-sdk-path)" "$relay" <<'JS'
const [path, sdk, relay] = process.argv.slice(2);
const providers = Object.fromEntries(["claude", "codex", "copilot", "opencode", "pi", "omp", "antigravity", "muse"].map((id) => [id, { enabled: false }]));
providers.demo = { extends: "acp", label: "Demo Agent", command: ["node", "/opt/review-demo/demo-agent.mjs"], env: { ACP_SDK: sdk }, params: { supportsMcpServers: false } };
const daemon = relay
  ? { relay: { enabled: true, endpoint: relay, publicEndpoint: relay, useTls: false, publicUseTls: false } }
  : { relay: { enabled: false } };
require("node:fs").writeFileSync(path, JSON.stringify({ daemon, agents: { providers } }, null, 2));
JS
fi
chown -R paseo:paseo /home/paseo /workspace
gosu paseo /opt/review-demo/seed-project.sh "/workspace/${DEMO_PROJECT:-demo-project}" || true
if [ -n "$relay" ]; then export PASEO_RELAY_ENABLED=true; else export PASEO_RELAY_ENABLED=false; fi
exec gosu paseo node "$(cat /etc/paseo-server-entry)"
