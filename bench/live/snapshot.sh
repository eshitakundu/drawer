#!/bin/sh
# Copy the gate from one commit into gates/, so a long run can not mix versions and replay needs no git.
#   sh bench/live/snapshot.sh d87d520
set -e
cd "$(dirname "$0")/../.."
d=bench/live/gates/$1; mkdir -p "$d/src" "$d/policies"
for f in src/core.js src/compile.js src/index.js policies/office.json; do git show "$1:$f" > "$d/$f"; done
echo '{"type":"module"}' > "$d/package.json"
git rev-parse "$1" > "$d/COMMIT"
