#!/bin/bash
# STAND-IN for CI only: not the review hosts' entrypoint (no firewall, no relay, no seeds that wait).
# It writes a throw-away config (every provider off except the stand-in Demo Agent, relay OFF), seeds
# the fake project and runs the daemon as user paseo, so the workflow can check that the image boots
# through its real ENTRYPOINT (tini -> this file) with the volume at /home/paseo.
set -eu
cfg="$PASEO_HOME/config.json"
mkdir -p "$PASEO_HOME"
if [ ! -f "$cfg" ]; then
  node - "$cfg" "$(cat /etc/review-acp-sdk-path)" <<'JS'
const [path, sdk] = process.argv.slice(2);
const providers = Object.fromEntries(["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }]));
providers.demo = { extends: "acp", label: "Demo Agent", command: ["node", "/opt/review-demo/demo-agent.mjs"], env: { ACP_SDK: sdk }, params: { supportsMcpServers: false } };
require("node:fs").writeFileSync(path, JSON.stringify({ daemon: { relay: { enabled: false } }, agents: { providers } }, null, 2));
JS
fi
chown -R paseo:paseo /home/paseo /workspace
gosu paseo /opt/review-demo/seed-project.sh "/workspace/${DEMO_PROJECT:-demo-project}" || true
export PASEO_RELAY_ENABLED=false
exec gosu paseo node "$(cat /etc/paseo-server-entry)"
