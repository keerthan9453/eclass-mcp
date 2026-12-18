#!/usr/bin/env bash
# Build build/eclass-mcp.mcpb: a one-click Claude Desktop extension with production dependencies only.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
rm -rf build/mcpb && mkdir -p build/mcpb
cp -R manifest.json package.json npm-shrinkwrap.json LICENSE README.md dist build/mcpb/
(cd build/mcpb && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
npx mcpb validate build/mcpb/manifest.json
npx mcpb pack build/mcpb build/eclass-mcp.mcpb
