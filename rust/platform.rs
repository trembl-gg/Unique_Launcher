#[cfg(windows)]
include!("lib.rs");
#[cfg(target_os = "linux")]
include!("linux.rs");
#[cfg(target_os = "macos")]
include!("macos.rs");
