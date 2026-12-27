#!/usr/bin/env bash
# Store screenshots (test branch only). Runs store-screenshots.yaml once per language on the
# already booted emulator/simulator: clean app data, device language, 9:41 status bar, neutral
# host name, then run-native.mjs with the store demo seed. PNGs land in $STORE_SHOTS/<lang>/.
# Usage: store-shots.sh android|ios   (iOS also needs DEVICE_ID and APP_PATH)
set -uo pipefail
unset ADB_TRACE
platform="$1"
: "${EVIDENCE:?}" "${APP_ID:?}" "${STORE_SHOTS:?}"
root_evidence="$EVIDENCE"
mkdir -p "$STORE_SHOTS"
status=0

# The header shows the host's name; use a neutral one instead of the runner's.
if [[ "$platform" == ios ]]; then
  sudo -n scutil --set ComputerName "MacBook Pro" || true
else
  echo "MacBook Pro" | sudo -n tee /proc/sys/kernel/hostname >/dev/null || true
fi

android_status_bar() {
  adb shell settings put global sysui_demo_allowed 1
  local b="am broadcast -a com.android.systemui.demo -e command"
  adb shell "$b enter" >/dev/null
  adb shell "$b clock -e hhmm 0941" >/dev/null
  adb shell "$b battery -e level 100 -e plugged false" >/dev/null
  adb shell "$b network -e wifi show -e level 4" >/dev/null
  adb shell "$b network -e mobile hide" >/dev/null
  adb shell "$b notifications -e visible false" >/dev/null
}

# Message times follow the device clock zone; pick a whole-hour zone where it is 9 a.m. now, so
# they read close to the 9:41 status bar.
morning_zone() {
  local utc_hour offset
  utc_hour=$((10#$(date -u +%H)))
  offset=$(((9 - utc_hour + 24) % 24))
  if ((offset > 14)); then offset=$((offset - 24)); fi
  if ((offset >= 0)); then echo "Etc/GMT-$offset"; else echo "Etc/GMT+$((-offset))"; fi
}

ios_prepare() {
  local languages="$1" locale="$2"
  xcrun simctl spawn "$DEVICE_ID" defaults write "Apple Global Domain" AppleLanguages -array "$languages"
  xcrun simctl spawn "$DEVICE_ID" defaults write "Apple Global Domain" AppleLocale -string "$locale"
  # The simulator takes the host's zone when it boots.
  sudo -n ln -sf "/usr/share/zoneinfo/$(morning_zone)" /etc/localtime || true
  xcrun simctl shutdown "$DEVICE_ID" || true
  xcrun simctl boot "$DEVICE_ID"
  xcrun simctl bootstatus "$DEVICE_ID" -b >/dev/null
  xcrun simctl status_bar "$DEVICE_ID" override --time "9:41" --dataNetwork wifi --wifiMode active \
    --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 \
    --operatorName "" || true
  xcrun simctl uninstall "$DEVICE_ID" "$APP_ID" || true
  xcrun simctl install "$DEVICE_ID" "$APP_PATH"
}

for lang in zh en; do
  echo "::group::store screenshots $platform $lang"
  export EVIDENCE="$root_evidence/store-$lang"
  mkdir -p "$EVIDENCE"
  if [[ "$platform" == ios ]]; then
    if [[ "$lang" == zh ]]; then ios_prepare zh-Hant-TW zh_TW; else ios_prepare en-US en_US; fi
  else
    adb shell pm clear "$APP_ID" >/dev/null || true
    if [[ "$lang" == zh ]]; then locale=zh-TW; else locale=en-US; fi
    adb shell cmd locale set-app-locales "$APP_ID" --locales "$locale" || true
    adb shell cmd locale get-app-locales "$APP_ID" > "$EVIDENCE/app-locales.txt" 2>&1 || true
    adb shell pm grant "$APP_ID" android.permission.POST_NOTIFICATIONS || true
    android_status_bar || true
    adb shell cmd alarm set-timezone "$(morning_zone)" || true
    # A zh-TW app makes Gboard switch to Zhuyin, which swallows Maestro's typed host address.
    # Without an IME the typed keys reach the field directly.
    adb shell ime list -s > "$EVIDENCE/ime.txt" 2>&1 || true
    if [[ "$lang" == zh ]]; then
      for ime in $(adb shell ime list -s | tr -d '\r'); do adb shell ime disable "$ime" || true; done
    else
      adb shell ime reset || true
    fi
  fi
  date > "$EVIDENCE/clock.txt"
  if MAESTRO_FLOW=store-screenshots.yaml SEED_STORE_DEMO=1 STORE_LANG="$lang" \
    node --import tsx packages/app/maestro/ci/run-native.mjs "$platform"; then
    echo "store screenshots $lang: flow passed"
  else
    echo "::warning::store screenshots $lang: flow failed; keeping what was captured"
    status=1
  fi
  mkdir -p "$STORE_SHOTS/$lang"
  find "$EVIDENCE" -path '*takeScreenshot*' -name '*.png' -exec cp {} "$STORE_SHOTS/$lang/" \;
  ls -l "$STORE_SHOTS/$lang" || true
  echo "::endgroup::"
done
exit "$status"
