#!/usr/bin/env bash
# Connected Workspace: check that the shared files are the same in PILOT and WANN Planner.
# Usage: scripts/check-shared-workspace.sh ../<other-repo>   (docs/CONNECTED_WORKSPACE.md, section 5)
set -euo pipefail
other="${1:?usage: check-shared-workspace.sh <path to the other repository>}"
cd "$(dirname "$0")/.."
status=0
for d in src/components/thoughts src/lib/thoughts src/components/boards src/lib/boards; do
  # Per-app adapters and each app's own unit tests may differ.
  diff -rq -x config.ts -x backend.ts -x planner.ts -x '*.test.ts' "$d" "$other/$d" || status=1
done
diff -q docs/CONNECTED_WORKSPACE.md "$other/docs/CONNECTED_WORKSPACE.md" || status=1
[ $status = 0 ] && echo "Shared files match."
exit $status
