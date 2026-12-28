#!/bin/bash
# run-e2e.sh: the phone app (0.18.1 APK) against a 0.18.1 review host image, on one GitHub runner.
# Run by .github/workflows/review-host-app-e2e.yml after it built the image (CI stand-ins for review/
# and apporo/, woowtech/review-host/standin/) and got the APK. Nothing here touches a real review host,
# relay, store or device: the relay is `wrangler dev --local` on the runner's loopback, the host is a
# container of the image on the runner, the phone is an emulator.
#
#   BRAND=woowtech|apporo IMG=<image> APK=<apk> APP_ID=<package> SCHEME=<brand scheme> SRC=<source tree>
#   E2E=<this folder> EVIDENCE=<output folder> run-e2e.sh
#
# The steps follow release-0181-prep/review-host-upgrade/e2e-0181.py and the reviewers' path:
#   relay up -> host boots as paseo with the relay on -> seeded chat waits for approval (CLI) ->
#   pairing link -> emulator + APK -> app welcome -> open the pairing link, confirm -> open the seeded
#   chat, see the approval card -> approve, see the Demo Agent's answer -> new chat, send, see answer.
# result.json lists every step as pass / fail / skipped.
#
# The pairing link is a credential: it is written to a 0600 file under $RUNNER_TEMP and handed to the
# emulator with `adb shell am start` (output discarded). It is never echoed, never passed to Maestro,
# and the step that confirms it saves no screenshot or view hierarchy. Every text file in $EVIDENCE
# is scrubbed of `#offer=` / `#connect=` payloads and of the link itself, and the run fails if any
# survives (mask-check.txt).
set -uo pipefail

: "${BRAND:?}" "${IMG:?}" "${APK:?}" "${APP_ID:?}" "${SCHEME:?}" "${SRC:?}" "${E2E:?}" "${EVIDENCE:?}"
RELAY_PORT=${RELAY_PORT:-8787}
HOST=127.0.0.1:6767
CHAT_PROMPT=pingreview4321
SECRET="$RUNNER_TEMP/e2e-secret"
mkdir -p "$EVIDENCE/steps" "$EVIDENCE/screenshots"
rm -rf "$SECRET"; mkdir -m 700 "$SECRET"
STEPS="$EVIDENCE/steps.tsv"; : > "$STEPS"
RELAY_PID=""; EMULATOR_PID=""; LOGCAT_PID=""
export DEVICE_ID=emulator-5554 ANDROID_SERIAL=emulator-5554

step() { # step <name> <pass|fail|skipped> [note]; the file is the state (seed_live runs in a subshell)
  printf '%s\t%s\t%s\n' "$1" "$2" "${3:-}" >> "$STEPS"
  echo "STEP $1: $2${3:+ ($3)}" >&2
}
ok_so_far() { ! cut -f2 "$STEPS" | grep -qx fail; }
first_fail() { awk -F'\t' '$2=="fail"{print $1; exit}' "$STEPS"; }
skip_rest() { local f; f=$(first_fail); for s in "$@"; do step "$s" skipped "after $f failed"; done; }
P() { docker exec -u 1000 -e HOME=/home/paseo review-e2e paseo "$@" --host "$HOST"; }

scrub_and_check() {
  local payload=""
  [ -s "$SECRET/payload" ] && payload=$(cat "$SECRET/payload")
  # Text files only (grep -I); PNGs are handled by which steps may save them.
  grep -rIl . "$EVIDENCE" 2>/dev/null | while read -r f; do
    PAYLOAD="$payload" perl -pi -e 's/((?:#|%23)(?:offer|connect)=)[A-Za-z0-9_%.~+\/=-]+/$1<masked>/g; if (length $ENV{PAYLOAD}) { s/\Q$ENV{PAYLOAD}\E/<masked>/g }' "$f"
  done
  # The scrubber's own check: a made-up payload in both forms must come out masked.
  local selftest=fail
  [ "$(printf 'a #offer=AbC123_-xyzXYZ0987654321 b %%23connect=QWE_rty-1234567890 c\n' | perl -pe 's/((?:#|%23)(?:offer|connect)=)[A-Za-z0-9_%.~+\/=-]+/$1<masked>/g')" = 'a #offer=<masked> b %23connect=<masked> c' ] && selftest=pass
  local leaks=0
  [ "$selftest" = pass ] || leaks=1
  if grep -rIlE '(#|%23)(offer|connect)=[A-Za-z0-9_-]{8,}' "$EVIDENCE" >/dev/null 2>&1; then leaks=1; fi
  if [ -n "$payload" ] && grep -rIlF -- "$payload" "$EVIDENCE" >/dev/null 2>&1; then leaks=1; fi
  # The pairing step's pictures and hierarchies would show the confirmation sheet: never kept.
  local pair_pngs; pair_pngs=$(find "$EVIDENCE/steps/02-pair" -type f \( -name '*.png' -o -name '*hierarchy*' \) 2>/dev/null | wc -l)
  {
    echo "scrubber self-test (made-up #offer= / %23connect= payloads masked): $selftest"
    echo "text files scanned: $(grep -rIl . "$EVIDENCE" 2>/dev/null | wc -l)"
    echo "files still holding an offer/connect payload or the link: $([ "$leaks" = 0 ] && echo none || echo FOUND)"
    echo "pictures or hierarchies kept from the pairing step: $pair_pngs"
    echo "screenshots kept: $(ls "$EVIDENCE/screenshots" 2>/dev/null | tr '\n' ' ')"
  } > "$EVIDENCE/mask-check.txt"
  cat "$EVIDENCE/mask-check.txt"
  [ "$leaks" = 0 ] && [ "$pair_pngs" = 0 ]
}

cleanup() {
  set +e
  if [ -n "$LOGCAT_PID" ]; then
    kill "$LOGCAT_PID" 2>/dev/null
    grep -v ' I Maestro ' "$RUNNER_TEMP/review-e2e-logcat.raw" > "$EVIDENCE/android-logcat.txt" 2>/dev/null
    rm -f "$RUNNER_TEMP/review-e2e-logcat.raw"
  fi
  if [ -n "$EMULATOR_PID" ]; then
    [ -s "$EVIDENCE/android-logcat.txt" ] || timeout 20 adb logcat -d > "$EVIDENCE/android-logcat.txt" 2>&1
    timeout 10 adb reverse --remove-all >/dev/null 2>&1
    kill "$EMULATOR_PID" 2>/dev/null
  fi
  P provider ls --json > "$EVIDENCE/host-providers-end.json" 2>&1
  docker logs review-e2e > "$EVIDENCE/host-container.log" 2>&1
  docker exec review-e2e cat /home/paseo/.paseo/daemon.log > "$EVIDENCE/daemon.log" 2>/dev/null
  docker rm -f review-e2e >/dev/null 2>&1
  [ -n "$RELAY_PID" ] && kill "$RELAY_PID" 2>/dev/null
  local mask=pass
  scrub_and_check || mask=fail
  rm -rf "$SECRET"
  node - "$STEPS" "$EVIDENCE/result.json" "$mask" <<'JS'
const fs = require("fs");
const [stepsFile, out, mask] = process.argv.slice(2);
const steps = fs.readFileSync(stepsFile, "utf8").trim().split("\n").filter(Boolean)
  .map((l) => { const [name, status, note] = l.split("\t"); return note ? { name, status, note } : { name, status }; });
const shots = fs.existsSync(process.env.EVIDENCE + "/screenshots") ? fs.readdirSync(process.env.EVIDENCE + "/screenshots").sort() : [];
const passed = steps.length > 0 && steps.every((s) => s.status === "pass") && mask === "pass";
fs.writeFileSync(out, JSON.stringify({
  brand: process.env.BRAND, image: process.env.IMG, appId: process.env.APP_ID, apk: process.env.APK_SOURCE || null,
  source: process.env.SOURCE_SHA || null, harness: process.env.GITHUB_SHA || null,
  pairing: "relay (wrangler dev --local on the runner, ws://127.0.0.1:" + (process.env.RELAY_PORT || 8787) + "), link opened by adb am start",
  passed, maskCheck: mask, steps, screenshots: shots.map((s) => "screenshots/" + s),
}, null, 2) + "\n");
JS
  cat "$EVIDENCE/result.json"
  [ "$mask" = pass ] || { echo "mask check failed"; exit 1; }
}
trap cleanup EXIT

maestro_step() { # maestro_step <flow basename> [-e K=V ...]
  local flow=$1; shift
  local dir="$EVIDENCE/steps/${flow%.yaml}"
  mkdir -p "$dir"; cp "$E2E/flows/$flow" "$dir/"
  local rc=0 attempt
  # One more try when the emulator's adb transport dropped (seen on hosted runners: adbd "connection
  # terminated" under memory pressure right after boot); a real UI failure fails both times.
  for attempt in 1 2; do
    rc=0
    timeout 60 adb wait-for-device >/dev/null 2>&1
    ( cd "$dir" && JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Xmx1024m" timeout 900 maestro --device "$DEVICE_ID" test \
        -e "APP_ID=$APP_ID" "$@" --format junit --output "$dir/results.xml" \
        --debug-output "$dir/debug" --test-output-dir "$dir/debug" "$dir/$flow" ) > "$dir/maestro-$attempt.log" 2>&1 || rc=$?
    cp "$dir/maestro-$attempt.log" "$dir/maestro.log"
    [ "$rc" = 0 ] && break
    grep -rqE 'device offline|DeviceServerDied|device .* not found' "$dir/maestro-$attempt.log" "$dir/debug" 2>/dev/null || break
    echo "  [${flow%.yaml}] adb transport dropped, retrying once" >&2
    sleep 15
  done
  if [ "$flow" = 02-pair.yaml ]; then
    find "$dir" -type f \( -name '*.png' -o -name '*hierarchy*' \) -delete
    if [ "$rc" != 0 ]; then
      # What was on screen, without any of its text: resource ids, enabled/focused, text lengths only.
      timeout 120 maestro --device "$DEVICE_ID" hierarchy 2>/dev/null | node -e '
        let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.indexOf("{");if(i<0)return;const out=[];
        (function w(n,d){const a=n.attributes||{};const id=a["resource-id"]||"";const t=(a.text||"").length,x=(a.accessibilityText||"").length;
          if(id||t||x)out.push(" ".repeat(d)+(id||"-")+" text="+t+" a11y="+x+(a.enabled==="false"?" DISABLED":"")+(a.focused==="true"?" focused":""));
          (n.children||[]).forEach(c=>w(c,d+1))})(JSON.parse(s.slice(i)),0);console.log(out.join("\n"))})' > "$dir/ids-on-failure.txt" 2>/dev/null || true
    fi
  else
    find "$dir" -type f -name '0[0-9]-*.png' -exec cp {} "$EVIDENCE/screenshots/" \;
    if [ "$rc" != 0 ]; then
      timeout 120 maestro --device "$DEVICE_ID" hierarchy > "$dir/hierarchy-on-failure.json" 2>/dev/null || true
    fi
  fi
  grep -vE '^\s*$' "$dir/maestro.log" | tail -25 | sed "s/^/  [${flow%.yaml}] /"
  return $rc
}

# ---- 1. the relay, on the runner's loopback ----
( cd "$SRC/packages/relay" && exec env WRANGLER_SEND_METRICS=false CI=1 node --experimental-vm-modules \
    ../../node_modules/wrangler/wrangler-dist/cli.js dev --local --ip 127.0.0.1 --port "$RELAY_PORT" \
    --var PASEO_RELAY_UPSTREAM: --live-reload=false --show-interactive-dev-session=false ) > "$EVIDENCE/relay.log" 2>&1 &
RELAY_PID=$!
relay_up=0
for _ in $(seq 1 90); do
  if curl -s -o /dev/null -m 3 "http://127.0.0.1:$RELAY_PORT/"; then relay_up=1; break; fi
  kill -0 "$RELAY_PID" 2>/dev/null || break
  sleep 2
done
if [ "$relay_up" = 1 ]; then step relay-up pass "wrangler dev --local on 127.0.0.1:$RELAY_PORT"; else step relay-up fail; tail -30 "$EVIDENCE/relay.log"; fi

# ---- 2. the review host: the image's own ENTRYPOINT, relay on (stand-in config), host network ----
if ok_so_far; then
  docker run -d --name review-e2e --network host -e "STANDIN_RELAY_ENDPOINT=127.0.0.1:$RELAY_PORT" "$IMG" >/dev/null
  up=0; ready=0
  for _ in $(seq 1 60); do curl -fsS -m 3 "http://$HOST/api/health" >/dev/null 2>&1 && { up=1; break; }; sleep 2; done
  for _ in $(seq 1 60); do P daemon status --json > "$EVIDENCE/host-status.json" 2>/dev/null && { ready=1; break; }; sleep 2; done
  line=$(node -e 'const j=require(process.argv[1]);const d=(j.providers||[]).find(p=>p.provider==="demo");console.log("demo="+(d&&d.available?"available":"missing")+" relay="+(j.relay&&j.relay.enabled?"on":"off")+" daemonVersion="+j.daemonVersion)' "$EVIDENCE/host-status.json" 2>/dev/null)
  users=$(docker exec review-e2e ps -o user= -C node | sort -u | tr '\n' ' ')
  echo "host: health=$up ws=$ready $line users=$users" | tee "$EVIDENCE/host-boot.txt"
  if [ "$up" = 1 ] && [ "$ready" = 1 ] && [ "$line" = "demo=available relay=on daemonVersion=0.18.1" ] && [ "$users" = "paseo " ]; then
    step host-boot pass "$line, node runs as paseo"
  else
    step host-boot fail "health=$up ws=$ready $line users=$users"
    docker logs review-e2e 2>&1 | tail -30
  fi
fi

# ---- 2b. Better Paseo, the built-in plugin, is in the installed server and starts (PR #60) ----
# npm pack used to drop its prepared entries; the daemon then logged "Failed to start built-in
# plugin ... Could not resolve "remend"". Both the files and a clean daemon.log are required.
if ok_so_far; then
  bp=$(docker exec review-e2e sh -c 'find / -xdev -path "*/builtin-plugins/better-paseo/server/builtin.js" -print 2>/dev/null | head -1')
  sleep 10
  docker exec review-e2e cat /home/paseo/.paseo/daemon.log > "$EVIDENCE/daemon-boot.log" 2>/dev/null || true
  bp_err=$(grep -c "Failed to start built-in plugin" "$EVIDENCE/daemon-boot.log" 2>/dev/null || true)
  echo "better-paseo builtin.js=${bp:-missing} start-errors=${bp_err:-0}" | tee "$EVIDENCE/better-paseo.txt"
  if [ -n "$bp" ] && [ "${bp_err:-0}" = 0 ] && [ -s "$EVIDENCE/daemon-boot.log" ]; then
    step better-paseo-loaded pass "prepared entries installed, no built-in plugin start error"
  else
    step better-paseo-loaded fail "builtin.js=${bp:-missing} start-errors=${bp_err:-0}"
    grep -m3 "built-in plugin" "$EVIDENCE/daemon-boot.log" 2>/dev/null || true
  fi
fi

# ---- 3. the seeded chat(s), as the hosts' entrypoint starts them, wait for approval ----
seed_live() { # seed_live <step> <folder> <title> <prompt>; prints the agent id on fd 3
  local name=$1 dir=$2 title=$3 prompt=$4 id="" n
  P project create "$dir" >/dev/null 2>&1 || true
  if ! P run --no-wait --provider demo --title "$title" --cwd "$dir" "$prompt" > "$EVIDENCE/$name-run.txt" 2>&1; then
    step "$name" fail "paseo run failed"; return 1
  fi
  for _ in $(seq 1 30); do
    id=$(P ls -a -g --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let r=JSON.parse(s);if(!Array.isArray(r))r=r.agents||[];for(const a of r)if((a.name??a.title)===process.argv[1])console.log(a.id)})' "$title" | head -1)
    if [ -n "$id" ]; then
      n=$(P inspect "$id" --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s);console.log((a.PendingPermissions||[]).length)})' 2>/dev/null)
      if [ "${n:-0}" -gt 0 ] 2>/dev/null; then step "$name" pass "'$title' waits for approval (CLI)"; echo "$id" >&3; return 0; fi
    fi
    sleep 4
  done
  step "$name" fail "'$title' never showed an approval card"; return 1
}
AGENT_ID=""
if ok_so_far; then
  project=$(docker exec review-e2e printenv DEMO_PROJECT)
  AGENT_ID=$(seed_live seed-waiting "/workspace/$project" "Try the demo agent" "Show me what you can do in this project." 3>&1 >/dev/null) || true
  if ok_so_far && [ "$BRAND" = apporo ]; then
    if docker exec -u 1000 -e HOME=/home/paseo -e SITE_DEMO_TARGET=/workspace/apporo-site-demo \
         -e SITE_DEMO_STATE=/home/paseo/.apporo-integrator-toolkit/site-workflow review-e2e \
         /opt/apporo-site-demo/seed-review-site.sh --reset >/dev/null 2>&1; then
      seed_live site-seed-waiting /workspace/apporo-site-demo "Try the Apporo site demo" "Check this site's configuration and fix what is wrong." 3>/dev/null || true
    else
      step site-seed-waiting fail "seed-review-site.sh failed"
    fi
  fi
fi

# What the host offers a new chat (diagnostics for the app's model picker).
if ok_so_far; then
  P provider ls --json > "$EVIDENCE/host-providers.json" 2>&1 || true
  P provider models demo --json > "$EVIDENCE/host-provider-demo-models.json" 2>&1 || true
  # The app preselects a host's only provider; the review hosts enable just the Demo Agent.
  enabled=$(node -e 'const l=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(l.filter((p)=>p.enabled==="Enabled").map((p)=>p.provider).join(","))' "$EVIDENCE/host-providers.json" 2>/dev/null || echo "?")
  if [ "$enabled" = demo ]; then step host-only-demo-enabled pass; else step host-only-demo-enabled fail "enabled: $enabled"; fi
fi

# ---- 4. the pairing link (only into $SECRET) ----
if ok_so_far; then
  if P daemon pair --json > "$SECRET/pair.json" 2>/dev/null && node - "$SECRET" "$SCHEME" <<'JS'
const fs = require("fs");
const [dir, scheme] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(dir + "/pair.json", "utf8"));
const i = typeof j.url === "string" ? j.url.indexOf("#offer=") : -1;
if (!j.relayEnabled || i < 0) process.exit(1);
const payload = j.url.slice(i + "#offer=".length).trim();
const offer = JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
if (!offer.serverId || !offer.relay || offer.relay.endpoint !== "127.0.0.1:" + (process.env.RELAY_PORT || 8787)) process.exit(2);
const w = (f, v) => fs.writeFileSync(dir + "/" + f, v, { mode: 0o600 });
w("payload", payload);
w("link", `${scheme}:///#offer=${payload}`);
w("server-id", offer.serverId);
fs.unlinkSync(dir + "/pair.json");
JS
  then
    # Also mask it in this job's log, in case anything ever printed it.
    echo "::add-mask::$(cat "$SECRET/payload")"
    step pairing-link pass "relay offer for 127.0.0.1:$RELAY_PORT, kept in a 0600 file on the runner"
  else
    step pairing-link fail "daemon pair --json gave no relay offer"
  fi
fi

# ---- 5. the emulator and the APK ----
if ok_so_far; then
  export ANDROID_USER_HOME="$RUNNER_TEMP/review-e2e-android-home"
  export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME" ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
  mkdir -p "$ANDROID_AVD_HOME"
  if timeout 600 sdkmanager 'system-images;android-35;google_apis;x86_64' > "$EVIDENCE/sdkmanager.log" 2>&1 \
     && echo no | avdmanager create avd --force --name review-e2e --path "$ANDROID_AVD_HOME/review-e2e.avd" \
          --package 'system-images;android-35;google_apis;x86_64' --device pixel_6 > "$EVIDENCE/avdmanager.log" 2>&1; then
    adb start-server >/dev/null 2>&1
    "$ANDROID_HOME/emulator/emulator" -avd review-e2e -port 5554 -no-window -no-snapshot -no-audio -no-boot-anim \
      -memory 4096 -cores 3 -gpu swiftshader_indirect > "$EVIDENCE/emulator.log" 2>&1 &
    EMULATOR_PID=$!
    booted=0
    if timeout 180 adb wait-for-device; then
      deadline=$((SECONDS + 300))
      while [ $SECONDS -lt $deadline ]; do
        [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { booted=1; break; }
        kill -0 "$EMULATOR_PID" 2>/dev/null || break
        sleep 2
      done
    fi
    if [ "$booted" = 1 ]; then
      for k in window_animation_scale transition_animation_scale animator_duration_scale; do timeout 15 adb shell settings put global $k 0; done
      # Let the first-boot work (package scans, Play services) settle before Maestro's driver starts.
      sleep 30
      step emulator-boot pass "android-35 google_apis x86_64, KVM"
    else
      step emulator-boot fail; tail -20 "$EVIDENCE/emulator.log"
    fi
  else
    step emulator-boot fail "sdkmanager/avdmanager"
  fi
fi
if ok_so_far; then
  timeout 15 adb shell pm list packages > "$EVIDENCE/packages-before.txt" 2>&1
  if timeout 180 adb install "$APK" > "$EVIDENCE/adb-install.txt" 2>&1 \
     && timeout 15 adb shell pm list packages > "$EVIDENCE/packages.txt" 2>&1 \
     && tr -d '\r' < "$EVIDENCE/packages.txt" | grep -x "package:$APP_ID" >/dev/null; then
    step apk-installed pass "$APP_ID"
  else
    step apk-installed fail; cat "$EVIDENCE/adb-install.txt"
  fi
  # The app pairs and talks to the host through the relay (daemon.log transport=relay is the proof),
  # which it reaches through the emulator's loopback; it is never pointed at the host's 6767.
  timeout 15 adb reverse "tcp:$RELAY_PORT" "tcp:$RELAY_PORT" >/dev/null || step adb-reverse fail
  timeout 15 adb logcat -c || true
  # Kept from here on (Maestro floods the ring buffer); filtered and scrubbed into the evidence at the end.
  adb logcat -v threadtime > "$RUNNER_TEMP/review-e2e-logcat.raw" 2>&1 &
  LOGCAT_PID=$!
fi

# ---- 6. the app: welcome, pair, seeded chat, approve, new chat ----
if ok_so_far; then
  if maestro_step 01-welcome.yaml; then step app-welcome pass; else step app-welcome fail; fi
fi
if ok_so_far; then
  # The link goes to the app only, as a VIEW intent on the brand's scheme. am's output names the
  # intent's data, so it is discarded; the device shell gets the link inside single quotes ('#').
  if timeout 60 adb shell "am start -W -a android.intent.action.VIEW -d '$(cat "$SECRET/link")' $APP_ID" > "$SECRET/am.txt" 2>&1; then
    # Only am's status lines (the Intent line names the link) and the resumed activity, for the record.
    grep -E '^(Status|LaunchState|Activity|TotalTime|WaitTime|Complete|Warning|Error)' "$SECRET/am.txt" | grep -v 'dat=' > "$EVIDENCE/pair-am-start.txt"
    sleep 3
    timeout 15 adb shell dumpsys activity activities 2>/dev/null | grep -E 'ResumedActivity' | grep -v 'dat=' >> "$EVIDENCE/pair-am-start.txt"
    if maestro_step 02-pair.yaml; then step pair pass "host confirmed in the app, welcome screen gone"; else step pair fail; fi
  else
    step pair fail "am start failed"
  fi
fi
AGENT_URL=""
[ -n "$AGENT_ID" ] && [ -s "$SECRET/server-id" ] && AGENT_URL="$SCHEME:///h/$(cat "$SECRET/server-id")/agent/$AGENT_ID"
if ok_so_far; then
  if maestro_step 03-seed-pending.yaml -e "AGENT_URL=$AGENT_URL"; then step app-seed-waiting pass "approval card shown"; else step app-seed-waiting fail; fi
fi
if ok_so_far; then
  if maestro_step 04-approve.yaml; then step app-approve-reply pass "Demo Agent answered after approval"; else step app-approve-reply fail; fi
fi
if ok_so_far; then
  if maestro_step 05-new-chat.yaml -e "CHAT_PROMPT=$CHAT_PROMPT"; then step app-new-chat-reply pass "pong $CHAT_PROMPT"; else step app-new-chat-reply fail; fi
fi
if ! ok_so_far; then
  all="relay-up host-boot better-paseo-loaded seed-waiting pairing-link emulator-boot apk-installed app-welcome pair app-seed-waiting app-approve-reply app-new-chat-reply"
  [ "$BRAND" = apporo ] && all="relay-up host-boot better-paseo-loaded seed-waiting site-seed-waiting pairing-link emulator-boot apk-installed app-welcome pair app-seed-waiting app-approve-reply app-new-chat-reply"
  todo=(); for s in $all; do grep -q "^$s	" "$STEPS" || todo+=("$s"); done
  [ ${#todo[@]} -gt 0 ] && skip_rest "${todo[@]}"
  exit 1
fi
exit 0
