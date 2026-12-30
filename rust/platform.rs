#[cfg(windows)]
include!("lib.rs");
#[cfg(target_os = "linux")]
include!("linux.rs");
