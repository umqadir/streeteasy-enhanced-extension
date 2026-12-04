#!/usr/bin/env bash
# Build the two release zips into dist/:
#   sleepeasy-extension.zip                 extension/ folder, for Load unpacked (GitHub release)
#   sleepeasy-chrome-store-v<version>.zip   manifest at the root, no localhost host permissions (Chrome Web Store)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/selfhost/extension"
DIST="$ROOT/dist"
VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$SRC/manifest.json")"

rm -rf "$DIST"
mkdir -p "$DIST/stage/extension" "$DIST/stage/store"
rsync -a --exclude '.DS_Store' "$SRC/" "$DIST/stage/extension/"
rsync -a --exclude '.DS_Store' "$SRC/" "$DIST/stage/store/"

python3 - "$DIST/stage/store/manifest.json" <<'EOF'
import json, sys
path = sys.argv[1]
manifest = json.load(open(path))
manifest["host_permissions"] = [h for h in manifest["host_permissions"] if "127.0.0.1" not in h and "localhost" not in h]
json.dump(manifest, open(path, "w"), indent=2)
open(path, "a").write("\n")
EOF

(cd "$DIST/stage" && zip -qrX "$DIST/sleepeasy-extension.zip" extension)
(cd "$DIST/stage/store" && zip -qrX "$DIST/sleepeasy-chrome-store-v$VERSION.zip" .)
rm -rf "$DIST/stage"

ls -l "$DIST"
