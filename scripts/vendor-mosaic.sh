#!/usr/bin/env bash
# Pack Mosaic at a fixed commit of its main branch into vendor/, for pnpm-workspace.yaml's overrides.
# Used until a Mosaic release includes ClickHouse (docs/adr/0001-live-datasets-through-mosaic.md).
# Usage: scripts/vendor-mosaic.sh <commit>
set -euo pipefail
commit=${1:?commit sha}
short=${commit:0:7}
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/vendor/mosaic-$short"
work=$(mktemp -d)
git -C "$work" init -q
git -C "$work" remote add origin https://github.com/uwdata/mosaic.git
git -C "$work" fetch -q --depth 1 origin "$commit"
git -C "$work" checkout -q FETCH_HEAD
(cd "$work" && pnpm install --frozen-lockfile && pnpm build)
mkdir -p "$out"
for d in packages/mosaic/core packages/mosaic/sql packages/vgplot/spec packages/vgplot/vgplot packages/vgplot/plot packages/vgplot/inputs; do
  (cd "$work/$d" && pnpm pack --pack-destination "$out" >/dev/null)
done
echo "Packed into $out. Point the overrides in pnpm-workspace.yaml at it, then pnpm install."
