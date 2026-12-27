#!/bin/bash
# STAND-IN for CI only: makes a fake demo project (a git repo with two placeholder files) at $1.
# Not the review hosts' seed-project.sh; no real project, user or host data.
set -eu
dir=${1:?usage: seed-project.sh <folder>}
[ -e "$dir/.git" ] && { echo "already seeded: $dir"; exit 0; }
mkdir -p "$dir/src"
printf '# %s (CI stand-in)\n\nPlaceholder project for the image check. Nothing real here.\n' "${DEMO_PROJECT_TITLE:-Demo}" > "$dir/README.md"
printf 'export const placeholder = "ci-stand-in";\n' > "$dir/src/index.ts"
git -C "$dir" init -q -b main
git -C "$dir" add -A
git -C "$dir" -c user.name="CI Stand-in" -c user.email=ci-standin@example.invalid commit -q -m "CI stand-in project"
echo "seeded $dir"
