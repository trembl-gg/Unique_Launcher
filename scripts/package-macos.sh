#!/bin/bash
set -euo pipefail
test "$(uname)" = Darwin
app="UNIQUE Guest Preview.app"
contents="$app/Contents"
root="$contents/Resources/app"
mkdir -p "$contents/MacOS" "$root/webview2"
install -m755 target/release/unique-launcher "$contents/MacOS/unique-launcher"
install -m755 "$(node -p process.execPath)" "$contents/MacOS/node"
cp -R main.js package.json unique.png renderer lib "$root/"
rsync -a --exclude=.bin --exclude=.package-lock.json --exclude='.env*' --exclude='.npmrc' \
  --exclude=tests/ --exclude=test/ --exclude=__tests__/ --exclude=examples/ --exclude=fixtures/ \
  --exclude='*.map' --exclude='*.pem' --exclude='*.key' node_modules/ "$root/node_modules/"
cp webview2/{electron-shim,node-backend}.js "$root/webview2/"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>gg.trembl.unique.guestpreview</string>
<key>CFBundleName</key><string>UNIQUE Guest Preview</string>
<key>CFBundleExecutable</key><string>unique-launcher</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$root/lib/launcher-core.node"
codesign --force --sign - "$contents/MacOS/node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
"$contents/MacOS/node" -e 'require("node:assert/strict").equal(require("./UNIQUE Guest Preview.app/Contents/Resources/app/lib/launcher-core.node").javaMajor("openjdk 21"),21)'
