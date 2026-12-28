#!/bin/bash
# in-image-smoke.sh: runs INSIDE a throw-away container of a new 0.18.1 review image, started by
# upgrade-0181.sh `prepare` with --entrypoint /bin/bash and this folder mounted read-only at /smoke.
# It never sees the review volumes: the daemon runs in /tmp with a fresh identity and the relay OFF
# (config and env), on 127.0.0.1:6799, so nothing reaches relay.woowtech.io / relay.apporo.ai.
#
#   EXPECT_BRAND=woowtech|apporo EXPECT_ACP=<path stored in the hosts' config.json> /smoke/in-image-smoke.sh
#
# Prints one "ok ..." / "FAIL ..." line per check and a last line "SMOKE PASS" or "SMOKE FAIL n".
#
# Repository copy (woowtech/review-host/smoke/), run by .github/workflows/review-host-image-check.yml on an
# image built with CI stand-ins for review/ and apporo/ (woowtech/review-host/standin/). It is the Mac's
# release-0181-prep/review-host-upgrade/smoke/in-image-smoke.sh plus the lines marked "CI addition"
# (brand name, daemon version over HTTP, web UI 404, diag lines on failure); nothing was relaxed for the
# stand-ins. The "12/28 fix" (wait for WebSocket readiness) is in both copies.
# "INFO acp-path-differs <path>" is not a failure: upgrade-0181.sh then rewrites ACP_SDK in config.json.
set -u
fails=0
ok() { echo "ok   $*"; }
bad() { echo "FAIL $*"; fails=$((fails + 1)); }
G=/usr/local/lib/node_modules/@getpaseo
as_demo() { setpriv --reuid=1000 --regid=1000 --init-groups --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs "$@"; }

v=$(paseo --version 2>/dev/null | grep -o '[0-9][0-9.]*' | head -1)
[ "$v" = 0.18.1 ] && ok "version $v" || bad "version '$v' (want 0.18.1)"
[ "${ENABLE_CLAUDEAI_MCP_SERVERS:-}" = false ] && ok "ENABLE_CLAUDEAI_MCP_SERVERS=false" || bad "ENABLE_CLAUDEAI_MCP_SERVERS='${ENABLE_CLAUDEAI_MCP_SERVERS:-}'"
[ "${PASEO_WEB_UI_ENABLED:-}" = false ] && ok "web UI off" || bad "PASEO_WEB_UI_ENABLED='${PASEO_WEB_UI_ENABLED:-}'"
[ -f /etc/paseo-server-entry ] && [ -f "$(cat /etc/paseo-server-entry)" ] && ok "server entry $(cat /etc/paseo-server-entry)" || bad "server entry missing"
brand=$(node --input-type=module -e "const m = await import('$G/protocol/dist/brand-values.js'); console.log(m.BRAND.id)" 2>/dev/null)
[ "$brand" = "${EXPECT_BRAND:-}" ] && ok "brand $brand" || bad "brand '$brand' (want ${EXPECT_BRAND:-?})"
# CI addition: the brand's display name in the protocol pack (EXPECT_BRAND_NAME, e.g. "Apporo smart").
if [ -n "${EXPECT_BRAND_NAME:-}" ]; then
  bname=$(node --input-type=module -e "const m = await import('$G/protocol/dist/brand-values.js'); console.log(m.BRAND.name)" 2>/dev/null)
  [ "$bname" = "$EXPECT_BRAND_NAME" ] && ok "brand name '$bname'" || bad "brand name '$bname' (want $EXPECT_BRAND_NAME)"
fi
# 12/27 check: `npm install -g *.tgz` must wire @getpaseo/* to the seven packs, not to copies fetched from
# the npm registry (upstream Paseo's, without this fork's brand). A nested @getpaseo under a pack would be one.
# 12/28 (review): look at every depth, not only $G/<pack>/node_modules/@getpaseo/* (a copy can also sit
# under a dependency's own node_modules, e.g. $G/server/node_modules/<dep>/node_modules/@getpaseo/*).
nested=$(find "$G" -mindepth 3 -type d -path "$G/*/node_modules/@getpaseo/*" -prune -print 2>/dev/null | tr '\n' ' ')
[ -z "$nested" ] && ok "no nested @getpaseo copies at any depth (all from the packs)" || bad "nested @getpaseo copies (from the registry?): $nested"
acp=$(cat /etc/review-acp-sdk-path 2>/dev/null)
if [ -n "$acp" ] && [ -f "$acp" ]; then
  acpv=$(node -p "require('$(dirname "$(dirname "$acp")")/package.json').version" 2>/dev/null)
  # 12/28 (review): the hosts' Demo Agent is written against ACP SDK 0.17.1 (0.18.1's server pins ^0.17.1).
  [ "$acpv" = "${EXPECT_ACP_VERSION:-0.17.1}" ] && ok "acp sdk $acpv at $acp" || bad "acp sdk '$acpv' at $acp (want ${EXPECT_ACP_VERSION:-0.17.1})"
  [ "$acp" = "${EXPECT_ACP:-}" ] || echo "INFO acp-path-differs $acp"
else
  bad "acp sdk path not found"
fi
for f in /opt/review-demo/*.mjs; do node --check "$f" 2>/dev/null && ok "syntax $(basename "$f")" || bad "syntax $f"; done
(cd /opt/review-demo && sha256sum ./* | sed 's/^/info /')
if [ "${EXPECT_BRAND:-}" = apporo ]; then
  [ -x /opt/apporo-site-demo/seed-review-site.sh ] && [ -f /opt/apporo-toolkit/site-lib.mjs ] && [ "${REVIEW_SITE_WORKSPACE:-}" = /workspace/apporo-site-demo ] \
    && ok "apporo site overlay present" || bad "apporo site overlay missing"
fi

# ---- a daemon with a fresh identity, relay off ----
H=/tmp/smoke-home; WS=/tmp/smoke-ws; PORT=127.0.0.1:6799
mkdir -p "$H/.paseo" "$WS"
node - "$H/.paseo/config.json" "$acp" <<'JS'
const [path, sdk] = process.argv.slice(2);
const providers = Object.fromEntries(["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }]));
providers.demo = { extends: "acp", label: "Demo Agent", command: ["node", "/opt/review-demo/demo-agent.mjs"], env: { ACP_SDK: sdk }, params: { supportsMcpServers: false } };
require("node:fs").writeFileSync(path, JSON.stringify({ daemon: { relay: { enabled: false } }, agents: { providers } }, null, 2));
JS
chown -R 1000:1000 "$H" "$WS"
export HOME=$H PASEO_HOME=$H/.paseo PASEO_LISTEN=$PORT PASEO_RELAY_ENABLED=false
as_demo node "$(cat /etc/paseo-server-entry)" >/tmp/smoke-daemon.log 2>&1 &
dpid=$!
up=0
for _ in $(seq 1 60); do
  curl -fsS -m 3 "http://$PORT/api/health" >/dev/null 2>&1 && { up=1; break; }
  sleep 2
done
[ "$up" = 1 ] && ok "daemon health on $PORT" || { bad "daemon did not answer within 120 s"; tail -5 /tmp/smoke-daemon.log | sed 's/^/log  /'; }
P() { as_demo paseo "$@" --host "$PORT"; }
if [ "$up" = 1 ]; then
  # CI addition: the daemon's own version over HTTP, and no web UI (PASEO_WEB_UI_ENABLED=false -> 404).
  dver=$(curl -fsS -m 5 "http://$PORT/api/status" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).version)}catch{console.log("")}})')
  [ "$dver" = 0.18.1 ] && ok "daemon /api/status version $dver" || bad "daemon /api/status version '$dver' (want 0.18.1)"
  wcode=$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://$PORT/" 2>/dev/null)
  [ "$wcode" = 404 ] && ok "web UI GET / -> 404" || bad "web UI GET / -> '$wcode' (want 404)"
  # 12/28 fix: /api/health answers as soon as HTTP listens, but 0.18.1 refuses WebSocket clients (HTTP 503
  # "Server not ready") until its plugins have started (bootstrap.ts: pluginRuntime.start() before
  # beginAcceptingConnections()). The CLI talks WebSocket, so wait until `daemon status` connects.
  ready=0
  for _ in $(seq 1 60); do
    st=$(P daemon status --json 2>/tmp/smoke-status.err) && { ready=1; break; }
    sleep 2
  done
  [ "$ready" = 1 ] && ok "daemon accepts CLI connections" || bad "daemon never accepted CLI connections within 120 s"
  # CI addition (12/28 plugfix): built-in plugins start before the daemon accepts WebSocket clients, so their outcome is in
  # the log by now. 0.18.1's npm pack once dropped Better Paseo's prepared entries (a copied .gitignore) and
  # the daemon logged "Failed to start built-in plugin ... Could not resolve \"remend\"" (Tasks board gone).
  pfail=$(grep -c 'Failed to start built-in plugin' /tmp/smoke-daemon.log 2>/dev/null); pfail=${pfail:-0}
  [ "$pfail" = 0 ] && ok "daemon log has no 'Failed to start built-in plugin'" || { bad "daemon log: $pfail x 'Failed to start built-in plugin'"
    grep -m3 'Failed to start built-in plugin' /tmp/smoke-daemon.log | head -c 1500 | sed 's/^/diag plugin /'; }
  grep '"pluginId":"better-paseo"' /tmp/smoke-daemon.log 2>/dev/null | grep -q '"msg":"Loaded plugin"' \
    && ok "Better Paseo built-in plugin loaded" || bad "Better Paseo never logged 'Loaded plugin'"
  line=$(echo "$st" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);const p=(d.providers||[]).find(x=>x.provider==="demo");console.log(p&&p.available?"demo-available":"demo-missing", d.relay&&d.relay.enabled?"relay-on":"relay-off")})' 2>/dev/null)
  a=${line%% *}; b=${line#* }
  [ "$a" = demo-available ] && ok "Demo Agent provider available" || { bad "Demo Agent provider: ${a:-unreadable}"
    # CI addition (diagnostics only): what the CLI said.
    echo "$st" | head -c 1500 | sed 's/^/diag status-out /'; head -c 1500 /tmp/smoke-status.err | sed 's/^/diag status-err /'; }
  [ "$b" = relay-off ] && ok "relay off in the smoke daemon" || bad "relay not off in the smoke daemon (${b:-?})"
  # one live seed, as the entrypoint makes it (12/28: --no-wait; 0.18.1 calls -d a deprecated alias)
  seed_live() { # seed_live <folder> <title> <prompt>
    local dir=$1 title=$2 prompt=$3 id="" i st
    P project create "$dir" >/dev/null 2>&1 || true
    P run --no-wait --provider demo --title "$title" --cwd "$dir" "$prompt" >/tmp/smoke-run.out 2>&1 || { bad "run '$title' failed"
      head -c 1500 /tmp/smoke-run.out | sed 's/^/diag run /'; return; } # CI addition: diag lines
    for i in $(seq 1 30); do
      id=$(P ls -a -g --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let r=JSON.parse(s);if(!Array.isArray(r))r=r.agents||[];for(const a of r)if((a.name??a.title)===process.argv[1])console.log(a.id)})' "$title" | head -1)
      if [ -n "$id" ]; then
        st=$(P inspect "$id" --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s);console.log((a.PendingPermissions||[]).length)})' 2>/dev/null)
        [ "${st:-0}" -gt 0 ] 2>/dev/null && { ok "seed '$title' waits for approval"; return; }
      fi
      sleep 4
    done
    bad "seed '$title' never showed an approval card"
  }
  DEMO_DIR=$WS/${DEMO_PROJECT:-woow-home-dashboard}
  if as_demo env HOME=$H /opt/review-demo/seed-project.sh "$DEMO_DIR" >/dev/null 2>&1; then ok "demo project seeded"; else bad "seed-project.sh failed"; fi
  seed_live "$DEMO_DIR" "Try the demo agent" "Show me what you can do in this project."
  if [ "${EXPECT_BRAND:-}" = apporo ]; then
    if as_demo env HOME=$H SITE_DEMO_TARGET=$WS/apporo-site-demo SITE_DEMO_STATE=$H/.apporo-integrator-toolkit/site-workflow \
         /opt/apporo-site-demo/seed-review-site.sh --reset >/dev/null 2>&1 && [ -f "$WS/apporo-site-demo/apporo-site.json" ]; then
      ok "site demo seeded"
      seed_live "$WS/apporo-site-demo" "Try the Apporo site demo" "Check this site's configuration and fix what is wrong."
    else
      bad "site demo seed failed"
    fi
  fi
fi
[ "$fails" = 0 ] || tail -c 3000 /tmp/smoke-daemon.log | sed 's/^/diag daemon /' # CI addition
kill "$dpid" 2>/dev/null; wait "$dpid" 2>/dev/null
[ "$fails" = 0 ] && echo "SMOKE PASS" || echo "SMOKE FAIL $fails"
exit $((fails > 0))
