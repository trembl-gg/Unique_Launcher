#!/bin/bash
# Package only the public desktop entrypoint, JS resources and production modules.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Linux x86_64"
test -f lib/launcher-core.node
version="$(node -p "require('./package.json').version")~linux1"
stage="$(mktemp -d)"
app="$stage/usr/lib/unique-launcher"
mkdir -p "$app"/{node,webview2} "$stage"/{DEBIAN,usr/bin,usr/share/applications,usr/share/pixmaps}
install -m755 target/release/unique-launcher "$app/"
if [[ ${1:-deb} == rpm ]]; then ln -s /usr/bin/node "$app/node/node"; else install -m755 "$(node -p process.execPath)" "$app/node/node"; fi
cp main.js package.json unique.png "$app/"
cp -R lib renderer node_modules "$app/"
cp webview2/{electron-shim,node-backend}.js "$app/webview2/"
ln -s ../lib/unique-launcher/unique-launcher "$stage/usr/bin/unique-launcher"
install -m644 unique.png "$stage/usr/share/pixmaps/unique-launcher.png"
cat > "$stage/usr/share/applications/unique-launcher.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=UNIQUE Launcher
Exec=/usr/bin/unique-launcher
Icon=unique-launcher
Categories=Game;
Terminal=false
EOF
if [[ ${1:-deb} == rpm ]]; then
  # Upstream test shebangs refer to a project-local CoffeeScript interpreter.
  find "$app/node_modules/performance-now/test" -type f -name '*.coffee' -exec chmod a-x {} +
  top="$(mktemp -d)"
  export RPM_STAGE="$stage"
  cat > "$top/launcher.spec" <<'SPEC'
%global debug_package %{nil}
Name: unique-launcher
Version: %{appversion}
Release: 0.1.preview%{?dist}
Summary: UNIQUE Launcher Linux desktop preview
License: LicenseRef-Proprietary
ExclusiveArch: x86_64
Requires: gtk3, webkit2gtk4.1, libsecret, /usr/bin/secret-tool, gnome-keyring, xdg-utils, xclip, wl-clipboard, ca-certificates, nodejs >= 22
Recommends: java-21-openjdk
%description
UNIQUE Launcher preview for Fedora with WebKitGTK and a Rust N-API module.
%install
mkdir -p %{buildroot}
cp -a "$RPM_STAGE/usr" %{buildroot}/
%files
/usr/bin/unique-launcher
/usr/lib/unique-launcher
/usr/share/applications/unique-launcher.desktop
/usr/share/pixmaps/unique-launcher.png
SPEC
  rpmbuild -bb --define "_topdir $top" --define "appversion ${version%~linux1}" "$top/launcher.spec"
  cp "$top"/RPMS/x86_64/unique-launcher-*.rpm .
  for file in unique-launcher-*.rpm; do sha256sum "$file" | tee "$file.sha256"; done
  exit 0
fi
cat > "$stage/DEBIAN/control" <<EOF
Package: unique-launcher
Version: $version
Architecture: amd64
Maintainer: UNIQUE Launcher contributors <noreply@github.com>
Depends: libc6 (>= 2.39), libstdc++6, libgtk-3-0t64, libwebkit2gtk-4.1-0, libxdo3, libssl3t64, ca-certificates, xdg-utils, libsecret-tools, xclip, wl-clipboard, gnome-keyring | keepassxc
Recommends: xdg-desktop-portal-gtk, openjdk-21-jre
Description: UNIQUE Launcher Linux desktop preview (WebKitGTK)
EOF
chmod 755 "$stage"
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct)}"
dpkg-deb --root-owner-group -Zxz -z3 --build "$stage" unique-launcher-amd64.deb
sha256sum unique-launcher-amd64.deb > unique-launcher-amd64.deb.sha256
