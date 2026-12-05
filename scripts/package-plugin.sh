#!/usr/bin/env bash
# Build a self-contained, importable plugin zip from the current checkout:
# the plugin folder + this repo's server bundled into a single file, with
# .mcp.json pointing at it instead of the npm package.
# Output: leclerc-drive.plugin (a zip with the plugin at its root).
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp -R plugins/leclerc-drive/. "$stage/"
# The README is for repo readers: its screenshots live outside the plugin folder.
rm -f "$stage/README.md"

# Bundle the server (and its dependencies) into ONE file: no node_modules in the
# zip, so no symlinks, dotfiles or @scope folders for an uploader to trip on.
# index.ts reads ../package.json for its version, so keep that relative layout.
mkdir -p "$stage/server/dist"
npx --no-install esbuild dist/index.js --bundle --platform=node --format=esm \
  --target=node22 --outfile="$stage/server/dist/index.js" --log-level=warning \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
# The MCP App (React + @a2ui/web_core, one self-contained HTML file) is read at
# runtime from next to the bundle: server/dist/ui/app.html.
mkdir -p "$stage/server/dist/ui"
cp dist/ui/app.html "$stage/server/dist/ui/app.html"
node -e 'const p=require("./package.json");console.log(JSON.stringify({name:p.name,version:p.version,type:"module"}))' \
  > "$stage/server/package.json"

cat > "$stage/.mcp.json" <<'JSON'
{
  "mcpServers": {
    "leclerc-drive": {
      "command": "node",
      "args": ["${CLAUDE_PLUGIN_ROOT}/server/dist/index.js"]
    }
  }
}
JSON

# Zip in the temp dir, then copy: zip writes a temp file + rename, which some
# sandboxed folders refuse.
(cd "$stage" && zip -qrD "$stage.zip" . -x '*.DS_Store')
cp "$stage.zip" leclerc-drive.plugin
rm -f "$stage.zip"
echo "built leclerc-drive.plugin ($(du -h leclerc-drive.plugin | cut -f1))"
