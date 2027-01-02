# Native UI pilot

This is an isolated Rust GUI prototype. It does not start the production Node backend, WebView2, a game process, network requests, or account flows. Its build list is a static fixture and the launch button only changes an in-memory notice.

## Current vertical slice

- Native Iced window with a sidebar, library cards, selected-build state, Java/Rust-Horizon selector, and a dark purple palette.
- Layout switches to a compact sidebar below 900 logical pixels; card content remains in a scrollable area.
- State and messages are typed. Unit tests cover fixture identity, selection transitions, immutable fixture data, and the compact-layout threshold.
- The pilot has no connection to production profile storage or launch APIs. The displayed Java/Horizon selector is a UI fixture, not a compatibility claim.

## Why Iced

Iced is the current pilot choice because it is a Rust-native, message-driven GUI library with built-in windowing, widgets, and a software renderer option. `egui` is also a reasonable Rust-native choice, especially for rapid iteration, but its immediate-mode model and default visual character need a separate accessibility and product-fit pass. Slint is worth a later comparison for declarative UI and generated bindings, but it adds a distinct markup/compiler workflow and needs a licensing/deployment review before selection. This slice intentionally does not attempt a framework bake-off.

Blood Browser is not part of the design: it is a headless browser project, not a native desktop widget toolkit, and it would retain a web UI architecture. No Blood Browser code or binaries are used.

## Next integration boundary

Keep the current Node backend authoritative for profile data, credentials, downloads, updates, and game lifecycle until a separately reviewed typed Rust service contract exists. A future pilot can replace this fixture provider with a read-only adapter first; writes and launch actions should remain behind the existing backend until compatibility and recovery tests prove a safe migration path.

## Validation limits

The local machine does not have Cargo/rustc available. Windows CI is configured to compile and test this crate and upload an unsigned executable plus SHA-256. That artifact is for isolated UI review only; it is not an installer or release candidate. Native DPI scaling, keyboard navigation, and memory/CPU comparisons still require a real Windows GUI run.
