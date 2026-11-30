#!/bin/bash
set -euo pipefail
cat /etc/os-release
if [ "$BRAND" = woowtech ]; then name='woowtech smart'; pkg=io.woowtech.smart.desktop; port=19071; else name='Apporo smart'; pkg=com.apporo.smart.desktop; port=19072; fi
dnf -y install /tmp/test-package.rpm xorg-x11-server-Xvfb xauth dbus-daemon curl nodejs procps-ng
rpm -q "$pkg"
rpm -V "$pkg" > /tmp/rpm-verify.txt || true
cat /tmp/rpm-verify.txt
if grep -vE "^\.M\.\.\.\.\.\.\.    /opt/.*chrome-sandbox$" /tmp/rpm-verify.txt | grep -q .; then echo "Unexpected RPM verification difference"; exit 1; fi
[ "$(stat -c %a "/opt/$name/chrome-sandbox")" = 4755 ]
ls -l "/opt/$name/chrome-sandbox" "/usr/bin/$name"
useradd -m tester
mkdir -p /home/tester/proof
chown -R tester:tester /home/tester/proof
runuser -u tester -- env HOME=/home/tester/proof PASEO_HOME=/home/tester/proof/daemon PASEO_LISTEN=127.0.0.1:19876 PASEO_ELECTRON_FLAGS="--disable-gpu --remote-debugging-port=$port --password-store=basic" xvfb-run -a dbus-run-session -- "/usr/bin/$name" > /tmp/app.log 2>&1 &
launcher=$!
trap 'kill "$launcher" 2>/dev/null || true; tail -80 /tmp/app.log || true' EXIT
for i in $(seq 1 90); do
  if curl -fsS "http://127.0.0.1:$port/json/list" > /tmp/pages.json 2>/dev/null && grep -q '"type": "page"' /tmp/pages.json; then break; fi
  kill -0 "$launcher" || { echo APP_EXITED; exit 1; }
  sleep 1
done
node - /tmp/pages.json <<'NODE'
const data=JSON.parse(require('fs').readFileSync(process.argv[2]));
if (!data.some(x => x.type==='page' && !x.url.startsWith('devtools:'))) throw Error('No renderer page');
console.log('FEDORA_RENDERER_TARGET',JSON.stringify(data.map(({type,url,title})=>({type,url,title}))));
NODE
runuser -u tester -- env HOME=/home/tester/proof PASEO_HOME=/home/tester/proof/daemon PASEO_LISTEN=127.0.0.1:19876 "/opt/$name/resources/bin/paseo" --version
for i in $(seq 1 45); do
  if runuser -u tester -- env HOME=/home/tester/proof PASEO_HOME=/home/tester/proof/daemon PASEO_LISTEN=127.0.0.1:19876 "/opt/$name/resources/bin/paseo" daemon status --json > /tmp/status.json 2>/dev/null; then break; fi
  sleep 2
done
cat /tmp/status.json
printf '\nFEDORA_INSTALLED_APP_PASS brand=%s\n' "$BRAND"
