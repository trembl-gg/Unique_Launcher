#!/bin/bash
# Only for a disposable Fedora CI container.
set -euo pipefail
test -f /.dockerenv
if [[ $1 == build ]]; then
dnf -y --setopt=install_weak_deps=False install rpm-build cargo gcc-c++ make pkgconf-pkg-config \
  webkit2gtk4.1-devel gtk3-devel openssl-devel /usr/lib64/libxdo.so nodejs npm
export CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
npm ci --ignore-scripts --omit=dev --no-audit --no-fund
bash scripts/build-linux-core.sh
cargo build --release --locked
bash scripts/package-linux.sh rpm
exit 0
fi
test "$1" = test
sha256sum -c unique-launcher-*.rpm.sha256
dnf -y --setopt=install_weak_deps=False install ./unique-launcher-*.rpm
rpm -V unique-launcher
/usr/lib/unique-launcher/node/node -e 'require("/usr/lib/unique-launcher/lib/launcher-core.node")'
if rpm -q cargo gcc gtk3-devel webkit2gtk4.1-devel | grep -E '^(cargo|gcc|gtk3-devel|webkit2gtk4.1-devel)-'; then exit 1; fi
dnf -y --setopt=install_weak_deps=False install xorg-x11-server-Xvfb dbus-daemon weston xdotool shadow-utils util-linux google-noto-sans-fonts mesa-dri-drivers
useradd -m tester
runuser -u tester -- bash -euc '
  export DISPLAY=:91
  Xvfb "$DISPLAY" -screen 0 1440x900x24 -nolisten tcp &
  sleep 1
  UNIQUE_WAYLAND_TEST=1 bash scripts/smoke-linux.sh /usr/bin/unique-launcher /usr/lib/unique-launcher
  UNIQUE_TEST_DISPLAY=1 bash scripts/smoke-linux.sh /usr/bin/unique-launcher /usr/lib/unique-launcher
'
