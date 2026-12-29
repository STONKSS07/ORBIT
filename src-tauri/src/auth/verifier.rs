use super::types::{OsAuthAvailability, WindowAnchor};

/// Internal availability states mapped from `UserConsentVerifierAvailability`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum VerifierAvailability {
    Available,
    DeviceNotPresent,
    NotConfiguredForUser,
    DisabledByPolicy,
    DeviceBusy,
    UnsupportedPlatform,
    Failed,
}

impl VerifierAvailability {
    pub(crate) fn to_os_auth_availability(self) -> OsAuthAvailability {
        match self {
            Self::Available => OsAuthAvailability::WindowsHelloAvailable,
            Self::DeviceBusy => OsAuthAvailability::Busy,
            Self::UnsupportedPlatform => OsAuthAvailability::UnsupportedPlatform,
            Self::DeviceNotPresent
            | Self::NotConfiguredForUser
            | Self::DisabledByPolicy
            | Self::Failed => OsAuthAvailability::Unavailable,
        }
    }
}

/// Internal verification outcomes mapped from `UserConsentVerificationResult`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum VerificationOutcome {
    Verified,
    DeviceNotPresent,
    NotConfiguredForUser,
    DisabledByPolicy,
    DeviceBusy,
    RetriesExhausted,
    Canceled,
    UnsupportedPlatform,
    Failed,
}

/// Synchronous OS user-presence verifier contract.
/// Always executed on a blocking worker (`tauri::async_runtime::spawn_blocking`)
/// so the Tauri UI/event loop is never blocked.
pub(crate) trait UserPresenceVerifier: Send + Sync + 'static {
    fn check_availability(&self) -> VerifierAvailability;
    fn request_verification(&self, anchor: WindowAnchor, prompt: &str) -> VerificationOutcome;
}
