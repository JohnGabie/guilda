#!/usr/bin/env bash
# Usage: batch.sh <arm> <k list, e.g. "1 2"> <progress file>
# Runs every case for the arm, at most 3 at the same time. Skips done runs. On exit 75 (usage limit) waits 10 min and retries.
set -u
arm="$1"; ks="$2"; progress="$3"
here="$(cd "$(dirname "$0")" && pwd)"
one() {
  arm="$1"; case_dir="$2"; k="$3"; progress="$4"; here="$5"
  for try in 1 2 3 4 5 6 7 8 9 10 11 12; do
    node "$here/run-arm.mjs" "$arm" "$case_dir" "$k" >>"$progress.log" 2>&1; code=$?
    if [ "$code" = 75 ]; then echo "$(date +%T) limit $arm $(basename "$case_dir")-$k wait" >>"$progress"; sleep 600; continue; fi
    echo "$(date +%T) exit=$code $arm $(basename "$case_dir")-$k" >>"$progress"; return
  done
}
export -f one
for k in $ks; do for d in "$here"/cases/*/; do printf '%s\0' "$arm" "${d%/}" "$k" "$progress" "$here"; done; done | xargs -0 -n5 -P3 bash -c 'one "$@"' _
echo "$(date +%T) batch finished" >>"$progress"
