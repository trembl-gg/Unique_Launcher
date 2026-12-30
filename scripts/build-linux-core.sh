#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -sm)" = 'Linux x86_64'
cargo build --locked --release --manifest-path core/Cargo.toml --target-dir core/target
install -m 755 core/target/release/libunique_launcher_core.so lib/launcher-core.node
node -e 'const core=require("./lib/launcher-core.node");require("node:assert/strict").equal(core.javaMajor("openjdk 21.0.1"),21)'
