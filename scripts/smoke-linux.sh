#!/bin/bash
set -euo pipefail
export HOME="$(mktemp -d)"
export XDG_RUNTIME_DIR="$HOME/run" XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
mkdir -m700 "$XDG_RUNTIME_DIR"
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1
display=(xvfb-run -a -s '-screen 0 1440x900x24')
if [[ ${UNIQUE_TEST_DISPLAY:-} == 1 ]]; then display=(); fi
if [[ ${UNIQUE_WAYLAND_TEST:-} == 1 ]]; then
  # Weston receives a virtual keyboard from Xvfb. Only the compositor and
  # test driver may connect to X11. The launcher must be Wayland-native.
  test -f /.dockerenv
  test "$DISPLAY" = :91
  unset DISPLAY
  export GDK_BACKEND=wayland XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=unique-test
  display=()
  DISPLAY=:91 weston --backend=x11 --width=1440 --height=900 --socket="$WAYLAND_DISPLAY" --idle-time=0 &
  compositor=$!
  trap 'kill "$compositor" 2>/dev/null || true' EXIT
  for i in {1..100}; do [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break; sleep .1; done
  test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"
  export UNIQUE_KEYBOARD_TEST=1
  (
    export DISPLAY=:91
    for i in {1..600}; do
      if grep -qsF 'Ready for Wayland keyboard' "$HOME/roundtrip"; then
        win=$(xdotool search --onlyvisible --class weston | head -1)
        test -n "$win"
        xdotool windowfocus --sync "$win"
        sleep .4
        xdotool type --delay 80 LinuxWebKit
        xdotool key Return
        break
      fi
      sleep .1
    done
  ) &
fi
echo "Testing GDK_BACKEND=$GDK_BACKEND DISPLAY=${DISPLAY:-unset}"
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
