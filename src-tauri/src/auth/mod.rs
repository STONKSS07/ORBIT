//! Native Rust-owned Advanced authorization controller, Windows Hello adapter,
//! and auth-only Tauri IPC commands (`ANTIGRAVITY-03A`, ADR Revision 5).

mod clock;
pub(crate) mod commands;
mod controller;
mod types;
mod verifier;
mod windows_hello;

pub(crate) use commands::{ensure_main_window, resolve_main_window_anchor};
#[allow(unused_imports)]
pub(crate) use controller::{AuthSessionController, InferenceLease, SessionCancelToken};
pub(crate) use types::{AiAuthError, NativeCapability, WindowAnchor};
#[cfg(target_os = "windows")]
pub(crate) use windows_hello::is_supported_windows_build;

#[cfg(test)]
pub(crate) use clock::{Clock, VirtualClock};
#[cfg(test)]
pub(crate) use controller::{
    ABSOLUTE_TTL, IDLE_TTL, MAX_CONCURRENT_REQUESTS, MAX_REQUESTS_PER_24H, MAX_REQUESTS_PER_MINUTE,
    MAX_SESSION_OUTPUT_TOKENS, MAX_SESSION_REQUESTS, RATE_LIMIT_WINDOW, STEP_UP_TTL,
};
#[cfg(test)]
pub(crate) use types::UnlockRequestDto;
#[cfg(test)]
pub(crate) use verifier::{UserPresenceVerifier, VerificationOutcome, VerifierAvailability};

#[cfg(test)]
mod tests;
