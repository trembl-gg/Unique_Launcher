#!/bin/bash
set -euo pipefail
export HOME="$(mktemp -d)"
export XDG_RUNTIME_DIR="$HOME/run" XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
mkdir -m700 "$XDG_RUNTIME_DIR"
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1
display=(xvfb-run -a -s '-screen 0 1440x900x24')
if [[ ${UNIQUE_TEST_DISPLAY:-} == 1 ]]; then display=(); fi
"${display[@]}" dbus-run-session -- bash -euo pipefail -c '
  eval "$(printf "temporary-ci-only" | gnome-keyring-daemon --unlock --components=secrets)"
  export GNOME_KEYRING_CONTROL
  node scripts/check-linux-vault.js --desktop
  node_bin=node
  if [[ -n "${2:-}" ]]; then node_bin="$2/node/node"; fi
  "$node_bin" scripts/check-linux-stdio.js "${2:-.}"
  export UNIQUE_SMOKE_GUEST=1
  timeout 60 "${1:-target/release/unique-launcher}" --smoke-test | tee "$HOME/roundtrip"
  grep -F "PASS WebKitGTK renderer -> Rust -> Node -> renderer" "$HOME/roundtrip"
' bash "${1:-}" "${2:-.}"
