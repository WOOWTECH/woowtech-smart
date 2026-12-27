#!/usr/bin/env bash
# STAND-IN for CI only: copies the placeholder apporo-site.json to SITE_DEMO_TARGET as a git repo.
# Same arguments and environment as the hosts' script (SITE_DEMO_TARGET, SITE_DEMO_STATE, --reset).
set -eu
SOURCE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${SITE_DEMO_TARGET:-/workspace/apporo-site-demo}"
STATE="${SITE_DEMO_STATE:-$HOME/.apporo-integrator-toolkit/site-workflow}"
case "$TARGET" in */apporo-site-demo) ;; *) echo "refusing target $TARGET" >&2; exit 2 ;; esac
case "$STATE" in */site-workflow) ;; *) echo "refusing state $STATE" >&2; exit 2 ;; esac
[ "${1:-}" = --reset ] && rm -rf -- "$TARGET"
[ -e "$TARGET/apporo-site.json" ] && exit 0
mkdir -p "$TARGET" "$STATE"
cp "$SOURCE/apporo-site.json" "$TARGET/"
git -C "$TARGET" init -q -b main
git -C "$TARGET" add -A
git -C "$TARGET" -c user.name="CI Stand-in" -c user.email=ci-standin@example.invalid commit -q -m "CI stand-in site"
