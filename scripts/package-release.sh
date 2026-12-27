#!/bin/bash
set -euo pipefail
version=$(node -p 'require("./package.json").version')
folder="dist/$version/Folio-darwin-arm64"
app="$folder/Folio.app"
# Seal the packaged resources locally. This is not a Developer ID signature.
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
npm run library
ln -s /Applications "$folder/Applications"
npm run dmg
cd "dist/$version"
hdiutil verify Folio.dmg
shasum -a 256 Folio.dmg > SHA256SUMS.txt
